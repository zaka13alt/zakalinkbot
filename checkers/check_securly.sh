#!/usr/bin/env bash
# Securly URL category checker — queries ALL regional squids and reads the categoryid
# each region's Smart-DNS squid leaks in its 302 redirect (no auth). categoryid = bitfield.
# Routed through the warp netns ($SECURLY_NETNS, default "warpns") since Securly's squids are
# datacenter-gated and only answer over WARP; set SECURLY_NETNS="" to go direct, or "mv" for mullvad.
NS="${SECURLY_NETNS-warpns}"
if [ -n "$NS" ]; then RUN=(ip netns exec "$NS"); else RUN=(); fi

ORDER=(us-east us-west us-central oregon uk)
declare -A REGIONS=(
  [us-east]="204.110.222.11 204.110.222.113"
  [us-west]="67.226.221.106 67.226.221.99"
  [us-central]="204.110.223.104 204.110.223.111"
  [oregon]="204.110.221.100 204.110.221.103"
  [uk]="67.226.223.10 67.226.223.100"
)
declare -A BITS=(
  [0x1]="Search Engines" [0x2]="YouTube" [0x8]="Inappropriate Adult Content" [0x10]="Drugs/Alcohol"
  [0x20]="Gambling" [0x40]="Other Adult Content" [0x80]="Social Media"
  [0x100]="Anonymous Proxies" [0x200]="Chat/Messaging" [0x1000]="Other Search Engines (no safe search)" [0x2000]="Social Networking"
  [0x4000]="Web Ads" [0x8000]="Streaming Media" [0x10000]="Games" [0x20000]="Health"
  [0x880000]="Education" [0x40000000000]="Shopping" [0x80000000]="Reference"
)
# categories a typical school Securly policy blocks (YouTube, proxies, social, games,
# streaming, adult, drugs, gambling, chat). Everything else (education/search/reference/
# shopping/ads/uncategorized) -> likely unblocked.
BLOCKED_MASK=$(( 0x2 | 0x8 | 0x10 | 0x20 | 0x40 | 0x80 | 0x100 | 0x200 | 0x1000 | 0x2000 | 0x8000 | 0x10000 ))
for d in "$@"; do
  for r in "${ORDER[@]}"; do
    c=""
    for PROXY in ${REGIONS[$r]}; do
      loc=$("${RUN[@]}" curl -sk --resolve "$d:443:$PROXY" --max-time 9 -o /dev/null -D - "https://$d/" 2>/dev/null | grep -i '^location:' | tr -d '\r')
      c=$(echo "$loc" | grep -oE 'categoryid=[0-9]+' | cut -d= -f2)
      [ -n "$c" ] && break
    done
    if [ -z "$c" ]; then printf "  %-10s %-32s (no response)\n" "$r" "$d"; continue; fi
    hex=$(printf "0x%x" "$c")
    tags=""
    for b in "${!BITS[@]}"; do (( c & b )) && tags+="${BITS[$b]} "; done
    if (( c & 0x880000 )); then verdict="likely unblocked"; elif (( c & BLOCKED_MASK )); then verdict="likely blocked"; else verdict="likely unblocked"; fi
    (( c & 0x100 )) && pflag="  (proxy)" || pflag=""
    printf "  %-10s cid=%-13s %-12s %-28s => %s%s\n" "$r" "$c" "$hex" "${tags:-uncategorized}" "$verdict" "$pflag"
  done
done
