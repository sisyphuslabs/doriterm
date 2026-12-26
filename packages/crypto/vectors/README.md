# Test vectors

The two `*_25519_ChaChaPoly_BLAKE2s` IK patterns this package implements, copied verbatim (entries filtered by
protocol name, JSON re-indented) from the official vector files:

| File                 | Entries                                                                      | Source                                                                                                                |
| -------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `cacophony.json`     | `Noise_IK_25519_ChaChaPoly_BLAKE2s`, `Noise_IKpsk2_25519_ChaChaPoly_BLAKE2s` | https://github.com/haskell-cryptography/cacophony/blob/18b7348c54fd61fcd0c220298883de0d09c8364d/vectors/cacophony.txt |
| `noise-c-basic.json` | `Noise_IK_25519_ChaChaPoly_BLAKE2s`                                          | https://github.com/rweather/noise-c/blob/5d0a74760320e5486ced302e36ccad91606aac43/tests/vector/noise-c-basic.txt      |

## CPace

`cpace-ristretto255-sha512.json` holds the CPACE-RISTR255-SHA512 vectors of draft-irtf-cfrg-cpace-21 (23 April 2026),
decoded verbatim from its base64 JSON blocks: A.1.2.1 (`prepend_len`), A.1.4.1 (`lv_cat`), B.3.1.1 (the generator),
B.3.9 (Ya, Yb, K and ISK) and B.3.11.1 (`scalar_mult_vfy`, valid and invalid). Source:
https://datatracker.ietf.org/doc/draft-irtf-cfrg-cpace/21/

## ML-KEM-768

`mlkem768-acvp.json` is a subset of NIST's ACVP vectors for FIPS 203, ML-KEM-768 only, copied verbatim (field names
kept, entries filtered, JSON re-indented) from usnistgov/ACVP-Server at commit c719d09ba78c58c8a2083f0967c23fafb2e088bc:
two `keyGen` cases, two `encapsulation` cases, one `decapsulation` case per reason (valid, modified ciphertext) and
one `encapsulationKeyCheck` case per outcome. Sources:
https://github.com/usnistgov/ACVP-Server/tree/c719d09ba78c58c8a2083f0967c23fafb2e088bc/gen-val/json-files/ML-KEM-keyGen-FIPS203
and .../ML-KEM-encapDecap-FIPS203 (`internalProjection.json` in each).

## ML-DSA-65

`mldsa65-acvp.json` is a subset of NIST's ACVP vectors for FIPS 204, ML-DSA-65 only, copied verbatim (field names kept,
entries filtered, JSON re-indented) from usnistgov/ACVP-Server at commit c719d09ba78c58c8a2083f0967c23fafb2e088bc: two
`keyGen` cases, two pure deterministic `sigGen` cases, two pure hedged `sigGen` cases, and six pure `sigVer` cases (two
valid plus one per invalid reason: modified message, hint, commitment, and `z`). Sources:
https://github.com/usnistgov/ACVP-Server/tree/c719d09ba78c58c8a2083f0967c23fafb2e088bc/gen-val/json-files/ML-DSA-keyGen-FIPS204,
.../ML-DSA-sigGen-FIPS204, and .../ML-DSA-sigVer-FIPS204 (`internalProjection.json` in each).

## Hybrid handshakes

`hybrid-handshake.json` is ours, not an external vector set: the bytes the v1.14 hybrid handshakes and the suite record
produce from the fixed inputs in `src/testing/hybrid-handshake-fixture.ts`, written by `scripts/hybrid-vectors.ts`. It pins
the bytes across changes; `src/noise/hybrid-reference.test.ts` checks the same runs against the contract's token order
independently of this file. Regenerate it only when the contract changes the bytes on purpose.
