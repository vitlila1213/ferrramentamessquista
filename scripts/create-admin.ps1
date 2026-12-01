# Cria um acesso de administrador no banco (Supabase). A senha fica oculta e nao passa pelo chat.
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host ''
Write-Host 'Novo acesso de ADMINISTRADOR - Barbearia Mesquita' -ForegroundColor Yellow
$name = Read-Host 'Seu nome'
$email = Read-Host 'E-mail para entrar'
$secure = Read-Host -AsSecureString 'Senha (minimo 6 caracteres, fica oculta)'
$secure2 = Read-Host -AsSecureString 'Repita a senha'

function Convert-Secret($s) {
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringAuto($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
$p1 = Convert-Secret $secure
$p2 = Convert-Secret $secure2
if ($p1 -ne $p2) { Write-Host 'As senhas nao conferem. Rode de novo.' -ForegroundColor Red; exit 1 }

$env:ADMIN_NAME = $name
$env:ADMIN_EMAIL = $email
$env:ADMIN_PASSWORD = $p1
node --env-file=.env server/create-admin.js
Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
Write-Host ''
Write-Host 'Pode voltar para o chat.' -ForegroundColor Green
