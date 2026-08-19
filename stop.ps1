# Stop Bimbel Automation Hub
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "Menghentikan container..." -ForegroundColor Cyan
docker compose down
Write-Host "Selesai. Data tetap di folder data\" -ForegroundColor Green
