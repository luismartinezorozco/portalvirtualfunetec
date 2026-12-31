#!/usr/bin/env bash
# Instala lo necesario en Google Cloud Shell, pide el token de Supabase y publica
# el servidor. Se puede repetir desde cero. El token no se muestra ni se guarda.
# Con --renovar anula primero las claves de Firebase del servidor y crea otra.
set -euo pipefail
clear 2> /dev/null || true
if [ "${1:-}" = --renovar ]; then
  export RENOVAR=1
  P=funetec-equalsby-oficial
  C=portal-servidor@$P.iam.gserviceaccount.com
  echo "Anulando las claves anteriores del servidor..."
  claves() { gcloud iam service-accounts keys list --iam-account="$C" --project="$P" --managed-by=user --format='value(name.basename())'; }
  # Google tarda en quitar de la lista una clave ya borrada: se repite hasta que no quede ninguna.
  for intento in {1..15}; do
    QUEDAN=$(claves)
    [ -n "$QUEDAN" ] || break
    for k in $QUEDAN; do gcloud iam service-accounts keys delete "$k" --iam-account="$C" --project="$P" --quiet > /dev/null 2>&1 || true; done
    sleep 5
  done
  [ -z "$QUEDAN" ] || { echo "Google aun muestra claves sin borrar. Espera unos minutos y repite."; exit 1; }
  echo "CLAVE ANTERIOR ANULADA."
fi
echo "Preparando. Puede tardar un minuto y no hay que tocar nada..."
mkdir -p ~/funetec && cd ~/funetec
[ -f package.json ] || npm init -y > /dev/null
[ -d portal ] || git clone -q -b claude/quirky-wright-mam80r https://github.com/luismartinezorozco/portalvirtualfunetec.git portal
git -C portal pull -q
npm install --silent --no-fund --no-audit supabase@2.122.1 firebase-admin@13.10.0
node_modules/.bin/supabase telemetry disable > /dev/null 2>&1 || true

# Lee sin mostrar el texto: cada letra se ve como un asterisco.
leer_token() {
  local letra
  TOKEN=''
  while IFS= read -rsn1 letra; do
    case $letra in
      '') break ;; # Enter
      $'\x7f' | $'\b') [ -z "$TOKEN" ] || { TOKEN=${TOKEN%?}; printf '\b \b'; } ;;
      [[:alnum:]_-]) TOKEN+=$letra; printf '*' ;;
    esac
  done
  echo
}

while true; do
  printf '\nPega aqui el token (veras asteriscos) y pulsa Enter:\n> '
  leer_token
  if [[ $TOKEN =~ ^sbp_[A-Za-z0-9_-]{20,}$ ]]; then break; fi
  if [ -z "$TOKEN" ]; then echo "No llego nada. Haz clic en esta ventana y pega con clic derecho > Pegar."
  else echo "Eso no es el token completo: debe empezar por sbp_. Copialo otra vez en Supabase."; fi
done
echo "Token recibido."
export SUPABASE_ACCESS_TOKEN=$TOKEN
bash portal/seguridad/supabase/publicar.sh funetec-equalsby-oficial zfluxhmzribpoqrupddz
