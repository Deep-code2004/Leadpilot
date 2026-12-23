# start_server.ps1
Set-Location 'd:\Downloads\leadpilot'
$env:SUPER_EMAIL='deepkhatri050@gmail.com'
$env:SUPER_PASSWORD='qwertyuiop123456789'
# Ensure data folder exists
if (-not (Test-Path 'data')) { mkdir data }
# Start the server
node server.js