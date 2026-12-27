# Proving-key ceremony: group_tx_2_2

Phase 1 is the public Perpetual Powers of Tau (Privacy & Scaling Explorations, 80 contributions), file
`ppot_0080_15.ptau` from https://pse-trusted-setup-ppot.s3.eu-central-1.amazonaws.com/pot28_0080/ppot_0080_15.ptau (blake2b `a6dd3adcf80f6716c4d082be2626e790af1f5ed3d760814dc439a07d91e93421382c91d4f705abe8cd90ef1956e4b7eaf58db29d81be5abe624dab4dae827f24`; PSE publishes no hash for this file, so this
is the hash of the copy we downloaded over HTTPS from PSE's own host on 2026-12-24). A full
`snarkjs powersoftau verify` of this file was started but not finished (it ran for many hours on a laptop and was
stopped), so the file is trusted on its source and pinned hash; `pnpm ceremony verify` still checks the final key
against it and the circuit. Anyone can run the full check: `snarkjs powersoftau verify ppot_0080_15.ptau`.
Phase 2 is below: each contributor added randomness in turn, then a Stellar ledger hash that closed after the last
contribution was applied as a beacon. The keys are sound if any one contributor discarded their randomness. Both phase-2 contributions were made on the
same machine (the project has one builder; the second came from the AI agent session helping build it), so phase 2
is only as trustworthy as that machine. Anyone may add a contribution and re-seal; that makes a new key, and the
verifier would be deployed again.

To check: build the circuit (`pnpm circuits:build`), fetch the phase-1 file, then
`node scripts/ceremony.mjs verify` with the final key; it must print the verification key hash at the bottom.

| # | step | by | at | contribution hash |
|---|------|----|----|-------------------|
| 0 | setup | groth16 setup | 2026-12-25T10:19:06.154Z | `ad0cc9fe389a7488f3a0c40210d51f7662966f5e406491cd92d94caf7e5bcd1579a551c259edd7b1a7c3070ac6fdee39e83527a230a12b8da343a15a7106c06e` |
| 1 | contribution | dami904 | 2026-12-25T10:19:54.524Z | `ba9935cc43996f22bea59585d0cc4353a2ae8e92153c919131a32008fcd66dff7c2c2dfc83f154c94357e1f069659c1bb75abf6d091499abd3b5c4f1929bd595` |
| 2 | contribution | Claude (agent session, same machine) | 2026-12-25T10:20:21.018Z | `0579082359f866476e9b392b3113938f968cd3b786548349ae25f86f04cbf5398f8d9535370fedc6dd92833474726d8200c7eff61b85eaafb96aa068b3a9d52f` |
| 3 | beacon | Stellar testnet ledger 6434085 | 2026-12-25T10:21:58.026Z | `457b28dc950232e76c70cc7d0ed03a98f270ceee5c592151a6e169addbad93e7` |

Verification key (blake2b of group_tx_2_2_vk.json): `9377fcf4aefd0b2d13a2bf6a5faef49e36e235099a08e49e2bbe866b66ac82c87a5ccd5b8eead888d11306b678fdf5b6b824f4518ae77d650426c9d9380f160a`
