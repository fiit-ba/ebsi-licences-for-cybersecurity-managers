# Gas report

What the governance contract's unbounded loops cost, measured on 9 December
2026 on the contracts as audited by CODESPECT, to decide whether to cap the
number of a TI's keys and cosigners (Slither's `calls-loop` findings). The
contracts were not changed for this report: it measures them as they are.

The EBSI PILOT charges no gas. These figures matter only on a network that
does, where a call that grows with the configuration could become expensive,
or too large for a block.

## How it was measured

[`test/gas/WorstCase.t.sol`](../test/gas/WorstCase.t.sol), run with

```bash
forge test --match-path "test/gas/*" -vv
```

- **Registries:** the EBSI mock DID Registry and Trusted Issuers Registry
  (`local/ebsi-mock`), wired as in [`test/EbsiTrustChain.t.sol`](../test/EbsiTrustChain.t.sol),
  not the stubs. The real EBSI registries may cost more or less per call.
- **Cold state:** every contract a call touches (the proxies, beacons and
  implementations of both contracts and both registries) is marked cold with
  `vm.cool` before the call, so each figure is that of the first call of its
  own transaction.
- **Transaction cost:** each figure includes the 21,000 gas every transaction
  pays. Calldata gas is not included; it is small next to these figures.
- **Build:** Forge 1.10.1, solc 0.8.26, via-IR, as deployed.
- **TI:** one TI with *keys* own keys (roles A and B in turn) and *cosigners*
  cosigner DIDs (role C, each with one key), under policies of 2 of 3, any
  role vetoes, no timelock (ADMIN's included, so the signature that completes
  a rule change's quorum applies it).

## Where the cost grows

| Loop | Over | Calls in each step |
|---|---|---|
| `roleOf` | the TI's cosigners | `checkController` in the DID Registry |
| `_rolesSigned` (the quorum, in `sign` and `execute`) | the proposal's signatures, at most one per role | `roleOf`, and so every cosigner again |
| `_rolesPresent` (a policy change, a key's removal, `setCosigners`) | keys and cosigners | `checkController` for each key: a key counts only while the DID Registry lists it |
| `_storeCosigners` (`setCosigners`, `addTi`) | cosigners × keys | `checkController`: no key may be both a TI key and a cosigner's |
| `_requireApart` (proposing a new key) | cosigners | `checkController` |
| `_dropSigner` | keys | none (storage only) |
| `isActiveTi` (`registerCertificate`, a reinstatement, every rule change, `setCosigners`) | the trust chain, at most `MAX_TRUST_CHAIN_DEPTH` (32) | `getLatestRevisionAttribute` in the Trusted Issuers Registry |

Nothing caps the number of keys (`proposeAddSigner`) or cosigners
(`setCosigners`). A role signs a proposal once, so a proposal holds at most
one counted signature per role (eight), however many keys the role has.

## Keys and cosigners

Gas per call. *Quorum signature* is the signature that completes a proposal's
quorum: the last cosigner's, whose DID `roleOf` reaches after every other
cosigner's, or with no cosigners a key of role B. *removeSigner* is the
signature that completes the quorum of a rule change removing the last key,
which then applies it.

| Keys | Cosigners | `roleOf` (not a signer) | `proposeAction` | Quorum signature | `execute` | `registerCertificate` | removeSigner | `setCosigners` |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 3 | 0 | 39,664 | 391,118 | 268,483 | 216,240 | 322,707 | 471,112 | 304,164 |
| 3 | 3 | 89,404 | 374,018 | 330,072 | 264,651 | 322,707 | 479,344 | 428,155 |
| 3 | 10 | 189,121 | 374,018 | 489,242 | 382,523 | 322,695 | 497,180 | 733,314 |
| 3 | 30 | 474,037 | 374,006 | 944,099 | 719,311 | 322,707 | 548,140 | 1,803,682 |
| 10 | 0 | 39,660 | 391,118 | 268,483 | 216,240 | 322,707 | 666,451 | 501,678 |
| 10 | 3 | 89,404 | 374,018 | 330,072 | 264,651 | 322,707 | 674,683 | 764,308 |
| 10 | 10 | 189,121 | 374,018 | 489,242 | 382,523 | 322,695 | 692,519 | 1,393,202 |
| 10 | 30 | 474,037 | 374,006 | 944,099 | 719,311 | 322,707 | 743,479 | 3,391,737 |
| 30 | 0 | 39,660 | 391,118 | 268,483 | 216,240 | 322,707 | 1,224,570 | 1,066,015 |
| 30 | 3 | 89,404 | 374,018 | 330,072 | 264,651 | 322,707 | 1,232,802 | 1,724,898 |
| 30 | 10 | 189,121 | 374,018 | 489,242 | 382,523 | 322,695 | 1,250,638 | 3,279,745 |
| 30 | 30 | 474,037 | 374,006 | 944,099 | 719,311 | 322,707 | 1,301,598 | 7,938,162 |
| 100 | 0 | 39,660 | 391,118 | 268,483 | 216,240 | 322,707 | 3,178,097 | 3,041,304 |
| 100 | 3 | 89,404 | 374,018 | 330,072 | 264,651 | 322,707 | 3,186,329 | 5,088,736 |
| 100 | 10 | 189,121 | 374,018 | 489,242 | 382,523 | 322,695 | 3,204,165 | 9,896,046 |
| 100 | 30 | 474,037 | 391,118 | 944,099 | 719,311 | 322,707 | 3,255,125 | 23,957,071 |

The first `proposeAction` of each test run costs about 17,000 more than the
rest: storage the earlier cases had already written.

## Trust chain

The TI accredited by a TAO at the end of a chain of *TAOs* from the RootTAO;
`isActiveTi` reads one attribute more than there are TAOs. Three keys, no
cosigners. Measured on the calls that check the TI's accreditation: a
reinstatement, proposed and executed, and a new record. A suspension or a
revocation does not check it, so its cost does not grow with the chain.

| TAOs above the TI | `proposeAction` (REINSTATE) | `execute` (REINSTATE) | `registerCertificate` |
|---:|---:|---:|---:|
| 1 | 526,129 | 333,935 | 322,707 |
| 2 | 560,277 | 368,088 | 356,852 |
| 4 | 628,588 | 436,410 | 425,146 |
| 8 | 765,258 | 573,114 | 561,831 |
| 16 | 1,038,878 | 846,764 | 835,407 |
| 31 | 1,552,765 | 1,360,732 | 1,349,271 |

Each TAO adds about 34,200 gas to every call that checks the TI. The chain is
already capped: `MAX_TRUST_CHAIN_DEPTH` is 32.

## What the figures show

- **The pilot's configuration is cheap.** Three keys and up to three
  cosigners keep every measured call under 0.5M gas.
- **Proposals no longer grow with keys.** A role signs once, so the quorum
  recounts at most one signature per role: `execute` is about
  `215k + 16.8k × cosigners`, the quorum signature about
  `262k + 22.7k × cosigners` (each within 1% of every measured case), and
  neither depends on the number of keys.
- **`roleOf` alone** costs about 14,400 more per cosigner for a key that is
  not a signer, since it walks all of them.
- **Removing a key grows with keys.** It asks the DID Registry whether every
  other key is still listed, as a policy change does: removing a key costs
  about `388k + 27.9k × keys` (+2.6k per cosigner, within 0.1% of every
  measured case), 3.3M gas for 100 keys.
- **`setCosigners` grows with keys × cosigners.** It asks the DID Registry,
  for every cosigner DID, about every key of the TI, to keep the two apart:
  about `0.19M + 28k × keys + 30k × cosigners + 6.7k × keys × cosigners`
  (within 10% of every measured case). 100 keys and 30 cosigners cost 24.0M
  gas, the costliest call measured. `addTi` runs the same check.
- **`registerCertificate` does not grow** with keys or cosigners.

### Beyond the measured range

From the fit above, extrapolated, not measured: the number of cosigners at
which `setCosigners` (and `addTi`) no longer fits a 30M-gas block.

| Keys | Cosigners at 30M gas (estimate) |
|---:|---:|
| 10 | ≈ 305 |
| 30 | ≈ 126 |
| 50 | ≈ 78 |
| 100 | ≈ 39 |

`execute` stays far from a block: about 1.9M gas with 100 cosigners.

## If limits are introduced

Worst-case `setCosigners` under some candidate caps, estimated from the same
fit:

| `MAX_SIGNERS` | `MAX_COSIGNERS` | Worst-case `setCosigners` (estimate) |
|---:|---:|---:|
| 10 | 5 | ≈ 1.0M |
| 20 | 10 | ≈ 2.4M |
| 50 | 16 | ≈ 7.4M |
| 100 | 30 | 24.0M (measured) |

No limit has been chosen; this report is the input for that decision. Since
`setCosigners` multiplies the two, it is bounded only when both are capped; a
cap on keys also bounds a key's removal and a policy change.
