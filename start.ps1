# Start Bimbel Automation Hub (n8n)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  Write-Host "File .env dibuat dari .env.example. Ganti password dan encryption key dulu." -ForegroundColor Yellow
  exit 1
}

New-Item -ItemType Directory -Force -Path "data\n8n", "data\files" | Out-Null

Write-Host "Menyalakan Bimbel Automation Hub..." -ForegroundColor Cyan
docker compose up -d

Write-Host ""
Write-Host "Siap. Editor: http://localhost:5678" -ForegroundColor Green
Write-Host "Log: docker compose logs -f n8n"
