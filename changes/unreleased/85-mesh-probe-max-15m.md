### Host

- Raise the mesh offline-member probe backoff ceiling (`DIAL_LIMITS.probeMaxMs`) from 5 minutes to 15 minutes while keeping instant presence wakeup, cutting 24/7 `PROVEN_HOST` offline-probe relay wakes by 3x (`doriface-relay#85`).
