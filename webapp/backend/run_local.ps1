# Run the FastAPI backend locally with SQLite — no Docker / PostgreSQL needed.
# Usage:  .\run_local.ps1
# Set ADMIN_EMAIL and ADMIN_PASSWORD in the environment before first start.

param(
    [int]$Port = 8000
)

Set-Location -Path $PSScriptRoot

# Environment variables take precedence over any .env file.
$env:DATABASE_URL   = "sqlite+pysqlite:///./local.db"
if (-not $env:JWT_SECRET) {
    $env:JWT_SECRET = python -c "import secrets; print(secrets.token_hex(32))"
}

$uvicorn = Join-Path $PSScriptRoot '.venv\Scripts\uvicorn.exe'
if (-not (Test-Path $uvicorn)) {
    $uvicorn = 'uvicorn'
}

Write-Host "Backend: http://127.0.0.1:$Port  |  DB: $PSScriptRoot\local.db"
& $uvicorn app.main:app --reload --port $Port
