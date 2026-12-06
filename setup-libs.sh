#!/usr/bin/env bash
set -e
cd ~
[ -x ~/bin/micromamba ] || curl -Ls https://micro.mamba.pm/api/micromamba/linux-64/latest | tar -xvj bin/micromamba
export MAMBA_ROOT_PREFIX=$HOME/mamba
if [ ! -d "$MAMBA_ROOT_PREFIX/envs/chromelibs" ]; then
 ~/bin/micromamba create -y -n chromelibs -c conda-forge nss nspr atk-1.0 at-spi2-atk at-spi2-core libcups libgbm cairo pango xorg-libxcomposite xorg-libxdamage xorg-libxfixes xorg-libxrandr libxkbcommon libdrm alsa-lib pulseaudio ffmpeg xorg-xvfb-server
else
 ~/bin/micromamba install -y -n chromelibs -c conda-forge pulseaudio ffmpeg xorg-xvfb-server
fi
echo "Done. Run ./start.sh"
