# Frozen integration correction after master #413

Master 204f25b0 adds DirectWorkspace, which embeds the shared AdStudio editor. Its page currently supplies rootDirect/adStudio messages only. The shared editor now also consumes adPostQuality.

- AC4: Both /root/ad-campaigns and /root/yandex-direct supply adPostQuality to the embedded editor. Preserve the new Direct campaign list/control UI and all existing permissions; no API or campaign state changes. Verify the integrated master with typecheck, targeted gate and generated catalog/CSS checks.
