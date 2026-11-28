# Grava a connection string do Supabase no arquivo .env (que nao vai para o GitHub).
$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root '.env'

Write-Host ''
Write-Host 'Cole a connection string do Supabase (Transaction pooler, porta 6543) e tecle Enter.' -ForegroundColor Yellow
Write-Host '(o texto fica oculto enquanto voce cola)' -ForegroundColor DarkGray
$secure = Read-Host -AsSecureString 'DATABASE_URL'
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$url = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr).Trim()
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)

if ($url -notmatch '^postgres(ql)?://') {
  Write-Host 'Isso nao parece uma connection string (deve comecar com postgresql://). Rode o script de novo.' -ForegroundColor Red
  exit 1
}
if ($url -match '\[YOUR-PASSWORD\]') {
  Write-Host 'Troque [YOUR-PASSWORD] pela senha do banco e rode de novo.' -ForegroundColor Red
  exit 1
}

$bytes = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$cron = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''

$content = "DATABASE_URL=$url`nCRON_SECRET=$cron`n"
[IO.File]::WriteAllText($envFile, $content, (New-Object Text.UTF8Encoding($false)))
Write-Host ''
Write-Host 'Pronto! .env salvo. Pode voltar para o chat.' -ForegroundColor Green
