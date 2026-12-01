#!/usr/bin/env bash
# Installs the shared libraries Chrome needs, into $HOME (no root). Run once per Cloud Shell session.
set -e
cd ~
[ -x ~/bin/micromamba ] || curl -Ls https://micro.mamba.pm/api/micromamba/linux-64/latest | tar -xvj bin/micromamba
export MAMBA_ROOT_PREFIX=$HOME/mamba
[ -d "$MAMBA_ROOT_PREFIX/envs/chromelibs" ] || ~/bin/micromamba create -y -n chromelibs -c conda-forge \
  nss nspr atk-1.0 at-spi2-atk at-spi2-core libcups libgbm cairo pango \
  xorg-libxcomposite xorg-libxdamage xorg-libxfixes xorg-libxrandr \
  libxkbcommon libdrm alsa-lib
echo "Done. Now run ./start.sh"
