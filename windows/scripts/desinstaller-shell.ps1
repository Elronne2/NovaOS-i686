# NovaOS — rétablit l'interface Windows classique pour l'utilisateur courant.
$key = 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Winlogon'
Remove-ItemProperty -Path $key -Name 'Shell' -ErrorAction SilentlyContinue
Write-Host "Interface Windows rétablie. Elle s'appliquera à la prochaine ouverture de session." -ForegroundColor Green
Start-Process explorer.exe
