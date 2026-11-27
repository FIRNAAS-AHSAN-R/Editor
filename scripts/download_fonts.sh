#!/bin/bash
# Download Google Fonts (static TTFs) from the google/fonts GitHub repo.
set -u
cd /tmp/fonts

base="https://raw.githubusercontent.com/google/fonts/main"

# single-weight display faces
declare -A statics=(
  ["Anton-Regular"]="ofl/anton/Anton-Regular.ttf"
  ["BebasNeue-Regular"]="ofl/bebasneue/BebasNeue-Regular.ttf"
  ["ArchivoBlack-Regular"]="ofl/archivoblack/ArchivoBlack-Regular.ttf"
  ["Bungee-Regular"]="ofl/bungee/Bungee-Regular.ttf"
  ["Righteous-Regular"]="ofl/righteous/Righteous-Regular.ttf"
  ["Creepster-Regular"]="ofl/creepster/Creepster-Regular.ttf"
  ["PermanentMarker-Regular"]="ofl/permanentmarker/PermanentMarker-Regular.ttf"
  ["Pacifico-Regular"]="ofl/pacifico/Pacifico-Regular.ttf"
  ["Lobster-Regular"]="ofl/lobster/Lobster-Regular.ttf"
  ["Poppins-Regular"]="ofl/poppins/Poppins-Regular.ttf"
  ["Poppins-Bold"]="ofl/poppins/Poppins-Bold.ttf"
)

# variable fonts (instanced to 400/700 afterwards)
declare -A vars=(
  ["Montserrat-VF"]="ofl/montserrat/Montserrat%5Bwght%5D.ttf"
  ["Oswald-VF"]="ofl/oswald/Oswald%5Bwght%5D.ttf"
  ["Roboto-VF"]="ofl/roboto/Roboto%5Bwdth,wght%5D.ttf"
  ["Raleway-VF"]="ofl/raleway/Raleway%5Bwght%5D.ttf"
  ["Lora-VF"]="ofl/lora/Lora%5Bwght%5D.ttf"
  ["PlayfairDisplay-VF"]="ofl/playfairdisplay/PlayfairDisplay%5Bwght%5D.ttf"
  ["Merriweather-VF"]="ofl/merriweather/Merriweather%5Bopsz,wdth,wght%5D.ttf"
  ["Caveat-VF"]="ofl/caveat/Caveat%5Bwght%5D.ttf"
  ["DancingScript-VF"]="ofl/dancingscript/DancingScript%5Bwght%5D.ttf"
)

fail=0
for name in "${!statics[@]}"; do
  if [ ! -s "$name.ttf" ]; then
    curl -sL --max-time 40 -o "$name.ttf" "$base/${statics[$name]}" || fail=1
  fi
done
for name in "${!vars[@]}"; do
  if [ ! -s "$name.ttf" ]; then
    curl -sL --max-time 40 -o "$name.ttf" "$base/${vars[$name]}" || fail=1
  fi
done

for f in *.ttf; do
  if ! file "$f" | rg -q "TrueType|OpenType"; then
    echo "BAD FILE: $f"
    fail=1
  fi
done
echo "download done (fail=$fail)"
ls -la
