#!/usr/bin/env bash
# Instala lo necesario en Google Cloud Shell, pide el token de Supabase y publica
# el servidor. Se puede repetir desde cero. El token no se muestra ni se guarda.
set -euo pipefail
clear 2> /dev/null || true
echo "Preparando. Puede tardar un minuto y no hay que tocar nada..."
mkdir -p ~/funetec && cd ~/funetec
[ -f package.json ] || npm init -y > /dev/null
[ -d portal ] || git clone -q -b claude/quirky-wright-mam80r https://github.com/luismartinezorozco/portalvirtualfunetec.git portal
git -C portal pull -q
npm install --silent --no-fund --no-audit supabase@2.122.1 firebase-admin@13.10.0
npx --no-install supabase telemetry disable > /dev/null 2>&1 || true

while true; do
  echo
  read -rsp "PEGA AQUI EL TOKEN NUEVO Y PULSA ENTER (no se vera nada): " TOKEN
  echo
  TOKEN=$(tr -d '[:space:]' <<< "$TOKEN")
  if [[ $TOKEN == sbp_* ]]; then break; fi
  echo "Eso no es el token: debe empezar por sbp_. Copialo otra vez en Supabase."
done
echo "Token recibido."
export SUPABASE_ACCESS_TOKEN=$TOKEN
bash portal/seguridad/supabase/publicar.sh funetec-equalsby-oficial zfluxhmzribpoqrupddz
