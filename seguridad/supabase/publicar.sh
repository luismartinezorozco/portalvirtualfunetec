#!/usr/bin/env bash
# Publica el servidor del portal en Supabase. Pensado para Google Cloud Shell.
#   bash publicar.sh PROYECTO_FIREBASE PROYECTO_SUPABASE
# Se puede repetir: solo crea la clave de Firebase si Supabase todavia no la tiene.
# La clave nunca se muestra y el archivo temporal se borra al terminar.
set -euo pipefail
FIREBASE=${1:?Falta el proyecto de Firebase}
SUPABASE=${2:?Falta el proyecto de Supabase}
CUENTA="portal-servidor@$FIREBASE.iam.gserviceaccount.com"
cd "$(dirname "$0")/.."
# Se llama al programa directamente: npx imprime el comando completo, con la clave.
PROGRAMA=$(command -v supabase || true)
for d in node_modules ../../node_modules; do [ -x "$d/.bin/supabase" ] && PROGRAMA=$PWD/$d/.bin/supabase; done
[ -n "$PROGRAMA" ] || { echo "Falta la herramienta de Supabase."; exit 1; }
supa() { "$PROGRAMA" "$@" --project-ref "$SUPABASE"; }

echo "1/4 Comprobando el acceso a Supabase..."
SECRETOS=$(supa secrets list 2>&1) || {
  printf '%s\n' "$SECRETOS" "No se pudo entrar a Supabase. El token no es valido o fue borrado: crea otro y repite."; exit 1; }

if [ -z "${RENOVAR:-}" ] && grep -qw FIREBASE_CUENTA <<< "$SECRETOS"; then
  echo "2/4 Supabase ya tiene la clave de Firebase: no se crea otra."
else
  echo "2/4 Creando una cuenta con permisos limitados en Firebase..."
  gcloud services enable iam.googleapis.com --project="$FIREBASE" --quiet
  gcloud iam service-accounts describe "$CUENTA" --project="$FIREBASE" > /dev/null 2>&1 || {
    gcloud iam service-accounts create portal-servidor --project="$FIREBASE" --display-name="Servidor del portal" --quiet
    sleep 10 # la cuenta tarda unos segundos en estar disponible
  }
  for rol in roles/datastore.user roles/firebaseauth.admin; do
    gcloud projects add-iam-policy-binding "$FIREBASE" --member="serviceAccount:$CUENTA" --role="$rol" --condition=None --quiet > /dev/null
  done
  TEMPORAL=$(mktemp -d)
  trap 'rm -rf "$TEMPORAL"' EXIT
  gcloud iam service-accounts keys create "$TEMPORAL/clave.json" --iam-account="$CUENTA" --project="$FIREBASE" --quiet
  supa secrets set "FIREBASE_CUENTA=$(node -p 'JSON.stringify(JSON.parse(fs.readFileSync(process.argv[1], "utf8")))' "$TEMPORAL/clave.json")" > /dev/null 2>&1 || {
    echo "No se pudo guardar la clave en Supabase."; exit 1; }
fi

echo "3/4 Publicando el servidor..."
supa functions deploy portal --use-api

echo "4/4 Comprobando que responde y rechaza a quien no tiene sesion..."
for _ in 1 2 3 4 5 6; do
  R=$(curl -s -m 20 -X POST "https://$SUPABASE.supabase.co/functions/v1/portal" -H 'content-type: application/json' -d '{"funcion":"crearCurso"}' || true)
  if [[ $R == *'"unauthenticated"'* ]]; then echo "LISTO: el servidor funciona."; exit 0; fi
  sleep 5
done
echo "El servidor no respondio como se esperaba: $R"
exit 1
