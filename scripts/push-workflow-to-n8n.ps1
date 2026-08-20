# Push workflow JSON ke n8n (via CLI di container Docker)
param(
  [string[]]$Workflow = @("Google-Drive-to-Bimbel-Sync.local.json")
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot\..

foreach ($name in @($Workflow)) {
  foreach ($part in ($name -split ',')) {
    $file = $part.Trim()
    if (-not $file) { continue }
    Write-Host "Import $file ke n8n..." -ForegroundColor Cyan
    docker exec bimbel-n8n n8n import:workflow --input="/workflows/$file"
  }
}

Write-Host "Selesai. Refresh editor n8n (F5) lalu Publish workflow." -ForegroundColor Green
