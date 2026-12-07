"""Open Continuous Performance Test (CPT) inspired by the IVA paradigm.

This is an intentionally open implementation: the target is the digit ``1`` and
the non-target is ``2``, in both a visual block and an auditory block. It does
not reproduce IVA-2 item content, norms, or proprietary scoring tables.

The server owns the trial protocol and recomputes every metric from the raw
per-trial responses. The client only reports when the participant responded;
it never supplies the scores that get persisted.

All metrics are computed per modality (visual / auditory) and overall:
hits, misses (omissions), false alarms (commissions), correct rejections,
hit rate, false-alarm rate, d-prime, mean hit RT and hit-RT standard deviation.
"""

from __future__ import annotations

import random
from statistics import NormalDist, median
from typing import Any

PROTOCOL_VERSION = "IVA-CPT-1"
RANDOMIZED_VERSION = "IVA-CPT-2"
MIXED_VERSION = "IVA-CPT-3"
MIXED_TRIALS = 360
PER_PERIOD = 60
TRIALS_PER_MODALITY = 20
TARGET_DIGIT = 1
NON_TARGET_DIGIT = 2
MODALITIES = ("visual", "auditory")
STIMULUS_DURATION_MS = 600
INTER_TRIAL_INTERVAL_MS = 1400


def _digit_sequence(rng: random.Random, n: int) -> list[int]:
    """Balanced 1/2 sequence (n/2 targets) with no run longer than three."""
    for _ in range(200):
        digits = [TARGET_DIGIT] * (n // 2) + [NON_TARGET_DIGIT] * (n - n // 2)
        rng.shuffle(digits)
        longest = 1
        run = 1
        for i in range(1, len(digits)):
            run = run + 1 if digits[i] == digits[i - 1] else 1
            longest = max(longest, run)
        if longest <= 3:
            return digits
    # Deterministic fallback: strict alternation is always valid.
    return [TARGET_DIGIT if i % 2 == 0 else NON_TARGET_DIGIT for i in range(n)]


def protocol(seed: int | None = None, mixed: bool = False) -> dict[str, Any]:
    """Generate an ordered trial sequence that the server can rebuild when scoring."""
    rng = random.Random(20261122 if seed is None else seed)
    trials: list[dict[str, Any]] = []
    if mixed:
        for _ in range(MIXED_TRIALS // PER_PERIOD):
            period = [(mode, digit) for mode in MODALITIES for digit in (1, 2)] * (PER_PERIOD // 4)
            rng.shuffle(period)
            trials.extend({"modality": mode, "digit": digit} for mode, digit in period)
    else:
        for modality in MODALITIES:
            trials.extend({"modality": modality, "digit": digit}
                          for digit in _digit_sequence(rng, TRIALS_PER_MODALITY))
    for index, trial in enumerate(trials):
        trial["index"] = index
    return {
        "protocol_version": MIXED_VERSION if mixed else (PROTOCOL_VERSION if seed is None else RANDOMIZED_VERSION),
        "seed": seed,
        "stimulus_duration_ms": STIMULUS_DURATION_MS,
        "inter_trial_interval_ms": INTER_TRIAL_INTERVAL_MS,
        "total_trials": len(trials),
        "target_digit": TARGET_DIGIT,
        "non_target_digit": NON_TARGET_DIGIT,
        "trials": trials,
    }


def _adjusted_rate(rate: float, trials: int) -> float:
    """Avoid infinite z-scores for 0% / 100% rates (Wright 0.5/N correction)."""
    if trials <= 0:
        return 0.5
    if rate <= 0.0:
        return 0.5 / trials
    if rate >= 1.0:
        return 1.0 - 0.5 / trials
    return rate


def _dprime(hit_rate: float, fa_rate: float, n_targets: int, n_non_targets: int) -> float:
    dist = NormalDist()
    z_hit = dist.inv_cdf(_adjusted_rate(hit_rate, n_targets))
    z_fa = dist.inv_cdf(_adjusted_rate(fa_rate, n_non_targets))
    return round(z_hit - z_fa, 3)


def _mean(values: list[float]) -> float:
    return round(sum(values) / len(values), 1) if values else 0.0


def _sd(values: list[float]) -> float:
    if len(values) < 2:
        return 0.0
    mean = sum(values) / len(values)
    variance = sum((v - mean) ** 2 for v in values) / (len(values) - 1)
    return round(variance**0.5, 1)


def _score_group(trials: list[dict[str, Any]], results: dict[int, dict[str, Any]]) -> dict[str, Any]:
    hits = misses = false_alarms = correct_rejections = 0
    multiple_responses = 0
    hit_rts: list[float] = []

    for trial in trials:
        result = results[trial["index"]]
        reaction = result.get("reaction_ms")
        count = int(result.get("response_count") or 0)
        responded = reaction is not None

        if count > 1:
            multiple_responses += 1

        if trial["digit"] == TARGET_DIGIT:
            if responded:
                hits += 1
                hit_rts.append(float(reaction))
            else:
                misses += 1
        else:
            if responded:
                false_alarms += 1
            else:
                correct_rejections += 1

    n_targets = hits + misses
    n_non_targets = false_alarms + correct_rejections
    hit_rate = round(hits / n_targets, 3) if n_targets else 0.0
    fa_rate = round(false_alarms / n_non_targets, 3) if n_non_targets else 0.0

    return {
        "hits": hits,
        "misses": misses,
        "false_alarms": false_alarms,
        "correct_rejections": correct_rejections,
        "hit_rate": hit_rate,
        "accuracy": round((hits + correct_rejections) / len(trials), 4) if trials else None,
        "inhibition_rate": round(correct_rejections / n_non_targets, 4) if n_non_targets else None,
        "false_alarm_rate": fa_rate,
        "d_prime": _dprime(hit_rate, fa_rate, n_targets, n_non_targets),
        "mean_hit_rt_ms": _mean(hit_rts),
        "rt_sd_ms": _sd(hit_rts),
        "median_hit_rt_ms": round(median(hit_rts), 1) if hit_rts else None,
        "rt_cv": round(_sd(hit_rts) / _mean(hit_rts), 4) if len(hit_rts) >= 2 and _mean(hit_rts) > 0 else None,
        "multiple_responses": multiple_responses,
        "target_count": n_targets,
        "non_target_count": n_non_targets,
    }


def score_cpt(results: list[dict[str, Any]], seed: int | None = None, mixed: bool = False) -> dict[str, Any]:
    """Recompute all scores from raw per-trial results. Caller validates shape."""
    proto = protocol(seed, mixed)
    trials = proto["trials"]
    by_index = {result["trial_index"]: result for result in results}

    per_modality: dict[str, Any] = {}
    for modality in MODALITIES:
        group = [trial for trial in trials if trial["modality"] == modality]
        per_modality[modality] = _score_group(group, by_index)

    overall = _score_group(trials, by_index)
    periods = []
    if mixed:
        for start in range(0, len(trials), PER_PERIOD):
            group = trials[start:start + PER_PERIOD]
            periods.append({
                "overall": _score_group(group, by_index),
                "per_modality": {
                    modality: _score_group([trial for trial in group if trial["modality"] == modality], by_index)
                    for modality in MODALITIES
                },
            })
        for mode, aggregate in [*per_modality.items(), ("overall", overall)]:
            first = periods[0]["overall"] if mode == "overall" else periods[0]["per_modality"][mode]
            last = periods[-1]["overall"] if mode == "overall" else periods[-1]["per_modality"][mode]
            aggregate["accuracy_change"] = round(last["accuracy"] - first["accuracy"], 4)
            aggregate["mean_rt_change_ms"] = (
                round(last["mean_hit_rt_ms"] - first["mean_hit_rt_ms"], 1)
                if first["hits"] and last["hits"] else None
            )

    return {
        "instrument": "IVA-CPT",
        "protocol_version": proto["protocol_version"],
        "seed": seed,
        "trial_results": [
            {**trial, "reaction_ms": by_index[trial["index"]]["reaction_ms"],
             "response_count": by_index[trial["index"]]["response_count"]}
            for trial in trials
        ],
        "target_digit": TARGET_DIGIT,
        "non_target_digit": NON_TARGET_DIGIT,
        "per_modality": per_modality,
        "overall": overall,
        "periods": periods,
        "disclaimer_fa": (
            "این آزمون یک ابزار غربالگری پژوهشی است و تشخیص بالینی محسوب نمی‌شود. "
            "نتایج باید توسط متخصص و در کنار سایر اطلاعات تفسیر شوند."
        ),
    }
