<#
  Fabrique Windows10-NovaOS.iso sur un PC Windows à partir de TON ISO officiel.
  Prérequis : Windows ADK « Outils de déploiement » (fournit oscdimg.exe).
  Usage : powershell -ExecutionPolicy Bypass -File build-iso-windows.ps1 -Source C:\ISO\Win10.iso [-Setup NovaOS-1.0.0-x64-nsis.exe]
#>
param([Parameter(Mandatory)][string]$Source, [string]$Output = (Join-Path (Split-Path $Source) 'Windows10-NovaOS-i686.iso'), [string]$Setup)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$oscdimg = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\Assessment and Deployment Kit\Deployment Tools" -Recurse -Filter oscdimg.exe -ErrorAction SilentlyContinue | Where-Object FullName -match 'amd64' | Select-Object -First 1
if (-not $oscdimg) { throw "oscdimg.exe introuvable : installe Windows ADK (Outils de déploiement)." }
$work = Join-Path $env:TEMP "novaos-iso"; Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
$img = Mount-DiskImage -ImagePath (Resolve-Path $Source) -PassThru; $drv = ($img | Get-Volume).DriveLetter + ':\'
Copy-Item "$drv*" $work -Recurse; Dismount-DiskImage -ImagePath (Resolve-Path $Source) | Out-Null
attrib -r "$work\*" /s /d | Out-Null
Copy-Item "$here\autounattend.xml" "$work\autounattend.xml"
$dest = "$work\sources\`$OEM`$\`$`$\Setup\NovaOS"; New-Item -ItemType Directory -Force $dest | Out-Null
Copy-Item "$here\setup\*" $dest
if ($Setup) { Copy-Item $Setup $dest } else { Write-Warning "Aucun installeur NovaOS fourni (-Setup) : NovaOS sera à installer après Windows." }
& $oscdimg.FullName -m -o -u2 -udfver102 -lWIN10_NOVAOS "-bootdata:2#p0,e,b$work\boot\etfsboot.com#pEF,e,b$work\efi\microsoft\boot\efisys.bin" $work $Output
Remove-Item $work -Recurse -Force
Write-Host "ISO prêt : $Output" -ForegroundColor Green
