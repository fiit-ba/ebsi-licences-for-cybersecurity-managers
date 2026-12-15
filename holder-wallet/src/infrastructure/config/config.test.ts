// Where EBSI's APIs and the licence registry are. The URLs and addresses come from the build's
// .env, and differ from one build to the next; what is checked here is what follows from them.
import { ebsi, issuersRegistryMarkers, licences, supportOfficeDid } from './Ebsi'

afterEach(() => {
  delete process.env.EBSI_API
  delete process.env.CONTRACT_TEMPLATES
})

describe("EBSI's APIs", () => {
  it("are found in the pilot's shape unless the Core API's is asked for", () => {
    expect(ebsi.didRegistry()).toMatch(/\/did-registry\/v5$/)
    expect(ebsi.trustedIssuersRegistry()).toMatch(/\/trusted-issuers-registry\/v5$/)
    expect(ebsi.trustedSchemasRegistry()).toMatch(/\/trusted-schemas-registry\/v3$/)
    expect(ebsi.ledger()).toMatch(/\/ledger\/v4\/blockchains\/besu$/)
    process.env.EBSI_API = 'core-v1'
    expect(ebsi.didRegistry()).toMatch(/\/v1\/did-registry$/)
    expect(ebsi.trustedIssuersRegistry()).toMatch(/\/v1\/issuers-registry$/)
    expect(ebsi.trustedSchemasRegistry()).toMatch(/\/v1\/schemas-registry$/)
    expect(ebsi.ledger()).toMatch(/\/v1\/ledger$/)
  })

  it('are configured when the build names where they are', () => {
    const base = ebsi.ledger().replace(/\/ledger\/v4\/blockchains\/besu$/, '')
    expect(ebsi.isConfigured()).toBe(base !== '')
    expect(base.endsWith('/')).toBe(false)
  })

  it("mark where a Trusted Issuers Registry's paths start, in either shape", () => {
    for (const marker of issuersRegistryMarkers) expect(marker).toMatch(/issuers-registry\/(v5\/)?$/)
  })
})

describe('the licence registry', () => {
  it('is recognised by the templates EBSI deployed it from', () => {
    expect(licences.templates()).toEqual({
      registry: { name: 'CertificateRegistry', version: '1' },
      governance: { name: 'CertificateGovernance', version: '1' },
    })
    process.env.CONTRACT_TEMPLATES = ' LicenceRegistry@2 , LicenceGovernance@3 '
    expect(licences.templates()).toEqual({
      registry: { name: 'LicenceRegistry', version: '2' },
      governance: { name: 'LicenceGovernance', version: '3' },
    })
  })

  it('is named by lower-case addresses, on a chain given by its number', () => {
    expect(licences.registry()).toBe(licences.registry().toLowerCase())
    expect(licences.factory()).toBe(licences.factory().toLowerCase())
    expect(Number.isInteger(licences.chainId())).toBe(true)
    expect(typeof supportOfficeDid()).toBe('string')
  })
})
