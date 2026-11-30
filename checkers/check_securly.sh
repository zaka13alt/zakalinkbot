#!/usr/bin/env bash
# Securly URL category checker — reads the categoryid the Smart-DNS squid proxy
# leaks in its 302 redirect (no auth needed). categoryid is a bitfield.
PROXY="${SECURLY_PROXY:-67.226.221.106}"   # 67.226.221.106 USWest / 204.110.222.11 USEast
declare -A BITS=(
  [0x1]="Search Engines" [0x8]="Inappropriate Adult Content" [0x10]="Drugs/Alcohol"
  [0x20]="Gambling" [0x40]="Other Adult Content" [0x80]="Social Media"
  [0x100]="Anonymous Proxies" [0x200]="Chat/Messaging" [0x2000]="Social Networking"
  [0x4000]="Web Ads" [0x8000]="Streaming Media" [0x10000]="Games"
  [0x880000]="Education" [0x40000000000]="Shopping" [0x80000000]="Reference"
)
for d in "$@"; do
  loc=$(curl -sk --resolve "$d:443:$PROXY" --max-time 12 -o /dev/null -D - "https://$d/" 2>/dev/null | grep -i '^location:' | tr -d '\r')
  c=$(echo "$loc" | grep -oE 'categoryid=[0-9]+' | cut -d= -f2)
  if [ -z "$c" ]; then printf "  %-32s (no response)\n" "$d"; continue; fi
  hex=$(printf "0x%x" "$c")
  tags=""
  for b in "${!BITS[@]}"; do (( c & b )) && tags+="${BITS[$b]} "; done
  (( c & 0x100 )) && flag="  <<< PROXY-FLAGGED" || flag=""
  printf "  %-32s cid=%-13s %-12s %s%s\n" "$d" "$c" "$hex" "${tags:-uncategorized}" "$flag"
done
