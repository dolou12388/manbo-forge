import React from 'react'

export const FORGE_NAME='Manbo Forge'
// Same geometry/colors as desktop/assets/forge-icon.svg. The official raster
// taskbar layers (16/24px) simplify the inner crease for pixel clarity.
export function ForgeIconShape(){return <>
  <rect width="512" height="512" rx="126" fill="#242424"/>
  <path fill="#E85C0C" d="M80 222 168 270 168 348 80 400Z"/>
  <path fill="#E85C0C" d="M432 222 344 270 344 348 432 400Z"/>
  <path fill="#963B12" d="M80 222 168 270 168 301Z"/>
  <path fill="#963B12" d="M432 222 344 270 344 301Z"/>
  <path fill="#FF933F" d="M80 128 256 222 256 320 80 224Z"/>
  <path fill="#FF8838" d="M256 222 432 128 432 224 256 320Z"/>
</>}
export function Mark(){return <svg className="mark" viewBox="0 0 512 512" fill="none" aria-hidden="true" focusable="false"><ForgeIconShape/></svg>}
export function Brand(){return <strong className="brand"><Mark/>{FORGE_NAME}</strong>}
export function ForgeLoginArt(){return <svg className="art" viewBox="0 0 500 760" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <rect width="500" height="760" fill="#eeeae5"/>
  <g transform="translate(112 242) scale(.54)"><ForgeIconShape/></g>
</svg>}
