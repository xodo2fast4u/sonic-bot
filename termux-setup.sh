set -e
pkg update -y
pkg upgrade -y
pkg install -y nodejs-lts git ffmpeg
if [ -f package.json ] && grep -q '"name": "sonic-bot"' package.json; then
  echo "Using the current sonic-bot folder."
else
  [ -d sonic-bot ] || git clone https://github.com/xodo2fast4u/sonic-bot.git
  cd sonic-bot
fi
npm install --omit=dev
echo "Done. Run: cd ~/sonic-bot && termux-wake-lock && npm start"
