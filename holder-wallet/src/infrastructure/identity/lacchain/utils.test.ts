// The LACChain helpers: keys and addresses, the registry's signed data, the bytes32
// conversions, DID parsing, verification methods and the mailbox's encrypted messages.
import * as eccryptoJS from 'eccrypto-js'
import * as ethutils from 'ethereumjs-util'
import bs58 from 'bs58'
import {
  attributeToHex,
  bytes32toString,
  checkTxExecution,
  createKeyPair,
  decryptMailboxMessages,
  getExistingMethods,
  getRelationship,
  keyAlgorithms,
  leftPad,
  parseDID,
  signData,
  stringToBytes,
  stringToBytes32,
  stripHexPrefix,
  toEthereumAddress,
} from './utils'

describe('keys and addresses', () => {
  it('creates a secp256k1 key pair whose address is that of its public key', () => {
    const { address, publicKey, privateKey } = createKeyPair()
    expect(privateKey).toMatch(/^[0-9a-f]{1,64}$/)
    expect(publicKey).toMatch(/^04[0-9a-f]{128}$/)
    expect(address).toBe(toEthereumAddress(publicKey))
    expect(address).toMatch(/^0x[0-9a-f]{40}$/)
  })

  it('derives the Ethereum address of a public key', () => {
    const privateKey = Buffer.from('01'.repeat(32), 'hex')
    const publicKey = '04' + ethutils.bufferToHex(ethutils.privateToPublic(privateKey)).slice(2)
    expect(toEthereumAddress(publicKey)).toBe(ethutils.bufferToHex(ethutils.privateToAddress(privateKey)))
  })

  it('strips a 0x prefix and pads to 32 bytes', () => {
    expect(stripHexPrefix('0xabc')).toBe('abc')
    expect(stripHexPrefix('abc')).toBe('abc')
    expect(leftPad('ab')).toBe('0'.repeat(62) + 'ab')
    expect(leftPad('ab', 4)).toBe('00ab')
    expect(leftPad('abcd', 4)).toBe('abcd')
  })
})

describe('signData', () => {
  it('signs the registry’s message for an identity with the key', async () => {
    const key = '02'.repeat(32)
    const registry = '0x' + 'aa'.repeat(20)
    const identity = '0x' + 'bb'.repeat(20)
    const { r, s, v } = await signData(identity, key, 'cafe', 1, registry)
    const message = `1900${'aa'.repeat(20)}${'0'.repeat(62)}01${'bb'.repeat(20)}cafe`
    const hash = ethutils.keccak256(Buffer.from(message, 'hex'))
    const signer = ethutils.ecrecover(hash, v, Buffer.from(r.slice(2), 'hex'), Buffer.from(s.slice(2), 'hex'))
    expect(ethutils.bufferToHex(ethutils.pubToAddress(signer))).toBe(
      ethutils.bufferToHex(ethutils.privateToAddress(Buffer.from(key, 'hex'))),
    )
  })
})

describe('bytes conversions', () => {
  it('turns text into 32 bytes and back', () => {
    const bytes = stringToBytes32('vm')
    expect(bytes).toBe('0x766d' + '0'.repeat(60))
    expect(bytes32toString(bytes)).toBe('vm')
    expect(stringToBytes32('x'.repeat(40))).toHaveLength(66)
  })

  it('turns text into bytes', () => {
    expect(stringToBytes('ab')).toBe('0x6162')
  })
})

describe('parseDID', () => {
  it('reads the method, the network and the id', () => {
    expect(parseDID('did:lac:openprotest:abc')).toEqual({
      did: 'did:lac:openprotest:abc',
      method: 'lac',
      network: 'openprotest',
      id: '0xabc',
    })
  })

  it('reads a path and a fragment', () => {
    expect(parseDID('did:lac:main:abc/keys#vm-1')).toEqual(
      expect.objectContaining({ path: '/keys', fragment: 'vm-1', id: '0xabc' }),
    )
  })

  it('refuses an empty or malformed DID', () => {
    expect(() => parseDID('')).toThrow('Missing DID')
    expect(() => parseDID('did:key')).toThrow('Invalid DID')
  })
})

describe('verification methods', () => {
  const methods = [{ id: 'vm-1' }, { id: 'vm-2' }]

  it('finds the methods a relationship names, skipping missing ones', () => {
    expect(getRelationship(methods, ['vm-2', 'vm-9'])).toEqual([{ id: 'vm-2' }])
    expect(getExistingMethods(methods, ['vm-1', 'vm-9'])).toEqual(['vm-1'])
  })

  it('names the key algorithms', () => {
    expect(keyAlgorithms.jwk).toBe('JsonWebKey2020')
  })
})

describe('attributeToHex', () => {
  it('decodes base64 and base58 values of an attribute key', () => {
    expect(attributeToHex('did/pub/vm/x/y/base64', Buffer.from('hi').toString('base64'))).toBe('0x6869')
    expect(attributeToHex('did/pub/vm/x/y/base58', bs58.encode(Uint8Array.from(Buffer.from('hi'))))).toBe('0x6869')
  })

  it('keeps hex and encodes other values', () => {
    expect(attributeToHex('did/pub/vm/x/y/hex', '0xabcd')).toBe('0xabcd')
    expect(attributeToHex('other', 'hi')).toBe('0x6869')
  })
})

describe('checkTxExecution', () => {
  const receipt = { from: '0xfrom', blockNumber: 7 }
  const contract = (events: unknown[] | Error) =>
    ({
      filters: { DIDAttributeChanged: jest.fn((from: string) => ({ from })) },
      queryFilter: jest.fn(async () => {
        if (events instanceof Error) throw events
        return events
      }),
    }) as any

  it('confirms a transaction that changed an attribute', async () => {
    const registry = contract([{}])
    await expect(checkTxExecution(receipt, registry)).resolves.toEqual({ executed: true })
    expect(registry.queryFilter).toHaveBeenCalledWith({ from: '0xfrom' }, 7, 7)
  })

  it('fails when the block holds no event or the query fails', async () => {
    await expect(checkTxExecution(receipt, contract([]))).rejects.toThrow('No events found')
    await expect(checkTxExecution(receipt, contract(new Error('rpc down')))).rejects.toThrow('rpc down')
  })
})

describe('decryptMailboxMessages', () => {
  it('decrypts each message sent to the key', async () => {
    const privateKey = Buffer.from('03'.repeat(32), 'hex')
    const publicKey = eccryptoJS.getPublic(privateKey)
    const asSent = (encrypted: eccryptoJS.Encrypted) =>
      Object.fromEntries(Object.entries(encrypted).map(([name, bytes]) => [name, { data: [...bytes] }]))
    const messages = [
      asSent(await eccryptoJS.encrypt(publicKey, Buffer.from('first'))),
      asSent(await eccryptoJS.encrypt(publicKey, Buffer.from('second'))),
    ]
    await expect(decryptMailboxMessages(privateKey, messages)).resolves.toEqual(['first', 'second'])
  })
})
