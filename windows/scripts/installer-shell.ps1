<#
  NovaOS — remplace l'interface Windows (explorer.exe) par NovaOS pour l'utilisateur courant.
  Usage : clic droit > Exécuter avec PowerShell   (ou : powershell -ExecutionPolicy Bypass -File installer-shell.ps1)
  Retour arrière : desinstaller-shell.ps1, ou Ctrl+Alt+Suppr > Gestionnaire des tâches > Fichier > explorer.exe
#>
$ErrorActionPreference = 'Stop'
$exe = Join-Path $env:LOCALAPPDATA 'Programs\NovaOS\NovaOS.exe'
if (-not (Test-Path $exe)) {
  $exe = Read-Host "NovaOS.exe introuvable dans $exe. Indique le chemin complet de NovaOS.exe"
  if (-not (Test-Path $exe)) { Write-Error "Fichier introuvable : $exe"; exit 1 }
}
$key = 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Winlogon'
if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
Set-ItemProperty -Path $key -Name 'Shell' -Value "`"$exe`" --shell"
Write-Host "NovaOS sera l'interface de $env:USERNAME à la prochaine ouverture de session." -ForegroundColor Green
Write-Host "Secours : Ctrl+Alt+E dans NovaOS relance l'Explorateur Windows."
$r = Read-Host "Fermer la session maintenant ? (o/n)"
if ($r -eq 'o') { shutdown.exe /l }
