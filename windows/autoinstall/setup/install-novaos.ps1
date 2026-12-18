# NovaOS — exécuté automatiquement à la première ouverture de session de Windows.
# Installe NovaOS, en fait l'interface de l'utilisateur, puis ferme la session.
$ErrorActionPreference = 'Continue'
$dir = 'C:\Windows\Setup\NovaOS'
Start-Transcript -Path "$dir\install.log" -Append | Out-Null
$setup = Get-ChildItem $dir -Filter 'NovaOS-*-nsis.exe' | Select-Object -First 1
if (-not $setup) { $setup = Get-ChildItem $dir -Filter 'NovaOS*.exe' | Where-Object Name -notmatch 'portable' | Select-Object -First 1 }
if ($setup) {
  Write-Host "Installation de $($setup.Name)…"
  Start-Process $setup.FullName -ArgumentList '/S' -Wait
} else { Write-Warning "Installeur NovaOS introuvable dans $dir" }
$exe = Join-Path $env:LOCALAPPDATA 'Programs\NovaOS\NovaOS.exe'
if (Test-Path $exe) {
  $key = 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Winlogon'
  Set-ItemProperty -Path $key -Name 'Shell' -Value "`"$exe`" --shell"
  New-Item -ItemType Directory -Force "$env:USERPROFILE\Desktop" | Out-Null
  Copy-Item "$dir\LISEZMOI-NovaOS.txt" "$env:USERPROFILE\Desktop\" -ErrorAction SilentlyContinue
  Write-Host 'NovaOS est maintenant l''interface de cet utilisateur.'
  Stop-Transcript | Out-Null
  shutdown.exe /l
} else { Write-Warning "NovaOS.exe absent : l'interface Windows est conservée."; Stop-Transcript | Out-Null }
