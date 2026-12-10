import type { Express } from 'express'
import { decodeJwt } from 'jose'
import assert from 'node:assert'
import { after, before, beforeEach, describe, test } from 'node:test'
import request from 'supertest'
import { config } from '../src/config'
import { hashPassword, hashToken } from '../src/services/tokens'
import { NotificationsService } from '../src/services/notifications'
import { UserStatus } from '../src/users/status'
import prisma from '../src/utils/prisma'
import { resetDb, setupTestServer, teardownTestServer } from './helper'

// Mock global fetch to intercept emails
const fetchCalls: { url: string; init: any; body: any }[] = []
const serviceTokenRequests: URLSearchParams[] = []
const eventStatuses: number[] = []
const originalFetch = global.fetch
let app: Express

type ExpectedAccessToken = {
  subject: string
  clientId: string
  scope: string
}

const registrationSignup = {
  type: 'group' as const,
  name: 'Test Community Administrator',
  language: 'en',
}

const assertAccessToken = (token: string, expected: ExpectedAccessToken) => {
  const decoded = decodeJwt(token)

  assert.strictEqual(decoded.iss, config.JWT_ISSUER)
  assert.strictEqual(decoded.aud, config.JWT_AUDIENCE)
  assert.strictEqual(decoded.sub, expected.subject)
  assert.strictEqual(decoded.client_id, expected.clientId)
  assert.strictEqual(decoded.scope, expected.scope)
  assert.strictEqual(typeof decoded.iat, 'number')
  assert.strictEqual(typeof decoded.exp, 'number')
  assert.ok(decoded.exp! > decoded.iat!)

  return decoded
}

async function requestActionToken({
  userId,
  purpose,
  email,
  signup,
  memberId,
}: {
  userId: string
  purpose: string
  email?: string
  signup?: Record<string, string>
  memberId?: string
}, expectedStatus = 200) {
  const authRes = await request(app)
    .post('/token')
    .type('form')
    .send({
      grant_type: 'client_credentials',
      client_id: 'komunitin-notifications',
      client_secret: 'replace-this-with-a-secure-password',
      scope: 'email',
    })
    .expect(200)

  const body = {
    userId,
    purpose,
    ...(email ? { email } : {}),
    ...(signup ? { signup } : {}),
    memberId,
  }

  const tokenRes = await request(app)
    .post('/action-token')
    .set('Authorization', `Bearer ${authRes.body.access_token}`)
    .type('json')
    .send(body)
    .expect(expectedStatus)

  return tokenRes.body as { token: string; email: string }
}

function assertAuthEmailEvent(
  call: { body: any, init: any },
  expected: {
    name: string
    userId: string
    email: string
    purpose?: string
    signup?: Record<string, string>
    code?: string | null
  },
) {
  assert.strictEqual(call.body.data.attributes.name, expected.name)
  assert.strictEqual(call.body.data.attributes.source, 'auth')
  assert.strictEqual(call.body.data.attributes.code, expected.code ?? null)
  assert.strictEqual(call.body.data.relationships.user.data.id, expected.userId)
  const data = call.body.data.attributes.data
  assert.deepStrictEqual(data, {
    user: expected.userId,
    email: expected.email,
    ...(expected.purpose ? { purpose: expected.purpose } : {}),
    ...(expected.signup ? { signup: expected.signup } : {}),
  })
  assert.ok(!('token' in call.body.data.attributes.data))
  assert.strictEqual(call.init.headers.Authorization, 'Bearer auth-notifications-token')
}

before(() => {
  global.fetch = async (url: any, init: any) => {
    if (String(url).endsWith('/token')) {
      const body = new URLSearchParams(init.body)
      serviceTokenRequests.push(body)
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'auth-notifications-token',
          expires_in: 3600,
          scope: 'notifications:write',
          token_type: 'Bearer',
        }),
      } as any
    }
    const status = eventStatuses.shift() ?? 201
    let body = null
    if (init && init.body) {
      body = JSON.parse(init.body)
    }
    fetchCalls.push({ url: String(url), init, body })
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => ({ data: { type: 'events', id: 'job-123' } }),
      text: async () => 'ok',
    } as any
  }
})

after(() => {
  global.fetch = originalFetch
})

before(async () => {
  ;({ app } = await setupTestServer())
})

after(async () => {
  await teardownTestServer()
})

describe('Auth Service Integration Tests', () => {
  beforeEach(async () => {
    await resetDb()
    fetchCalls.length = 0
    serviceTokenRequests.length = 0
    eventStatuses.length = 0
  })

  test('GET /health returns 200', async () => {
    await request(app)
      .get('/health')
      .expect('Content-Type', /application\/json/)
      .expect(200, { status: 'ok' })
  })

  test('POST /register creates an unverified user and sends validation email', async () => {
    const registerRes = await request(app)
      .post('/register')
      .type('json')
      .send({
        email: '  New.User@Example.ORG  ',
        password: 'password123',
        signup: {
          type: 'group',
          name: 'New Community Administrator',
          language: 'ca',
        },
      })
      .expect(201)

    assert.ok(registerRes.body.id)
    assert.strictEqual(registerRes.body.email, 'new.user@example.org')
    assert.strictEqual(registerRes.body.emailVerified, false)

    const user = await prisma.user.findUnique({
      where: { id: registerRes.body.id },
    })
    assert.ok(user)
    assert.strictEqual(user.email, 'new.user@example.org')
    assert.strictEqual(user.emailVerified, false)
    assert.strictEqual(user.status, UserStatus.Active)
    assert.notStrictEqual(user.passwordHash, 'password123')

    assert.strictEqual(fetchCalls.length, 1)
    assert.strictEqual(serviceTokenRequests.length, 1)
    assert.strictEqual(serviceTokenRequests[0].get('client_id'), 'komunitin-auth')
    assert.strictEqual(serviceTokenRequests[0].get('client_secret'), 'komunitin-auth-secret')
    assert.strictEqual(serviceTokenRequests[0].get('grant_type'), 'client_credentials')
    assert.strictEqual(serviceTokenRequests[0].get('scope'), 'notifications:write')
    const signup = {
      type: 'group',
      name: 'New Community Administrator',
      language: 'ca',
    }
    assertAuthEmailEvent(fetchCalls[0], {
      name: 'ValidationEmailRequested',
      userId: user.id,
      email: 'new.user@example.org',
      purpose: 'emailVerification',
      signup,
    })
    const { token } = await requestActionToken({
      userId: user.id,
      purpose: 'emailVerification',
      signup,
    })

    await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: '  NEW.USER@Example.ORG  ',
        password: 'password123',
        scope: 'email',
      })
      .expect(400)

    const confirmation = await request(app)
      .post('/email/confirm')
      .send({ token })
      .expect(200)
    assert.deepStrictEqual(confirmation.body, {
      id: user.id,
      email: 'new.user@example.org',
      emailVerified: true,
      signup,
    })

    const tokenRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'new.user@example.org',
        password: 'password123',
        scope: 'email',
      })
      .expect(200)

    const decoded = decodeJwt(tokenRes.body.access_token) as any
    assert.strictEqual(decoded.sub, user.id)
    assert.strictEqual(decoded.email_verified, true)

    const verifiedUser = await prisma.user.findUnique({ where: { id: user.id } })
    assert.ok(verifiedUser)
    assert.strictEqual(verifiedUser.emailVerified, true)
  })

  test('POST /register replaces an unverified registration', async () => {
    const firstRegistration = await request(app)
      .post('/register')
      .set('X-Forwarded-For', '203.0.113.10')
      .type('json')
      .send({
        email: 'duplicate@example.org',
        password: 'original-password',
        signup: registrationSignup,
      })
      .expect(201)

    await requestActionToken({
      userId: firstRegistration.body.id,
      purpose: 'emailChange',
      email: 'pending-change@example.org',
    })

    const replacement = await request(app)
      .post('/register')
      .set('X-Forwarded-For', '203.0.113.11')
      .type('json')
      .send({
        email: '  DUPLICATE@example.org  ',
        password: 'replacement-password',
        signup: registrationSignup,
      })
      .expect(201)

    assert.strictEqual(replacement.body.id, firstRegistration.body.id)
    assert.strictEqual(replacement.body.email, 'duplicate@example.org')
    assert.strictEqual(replacement.body.emailVerified, false)
    assert.strictEqual(await prisma.user.count({ where: { email: 'duplicate@example.org' } }), 1)
    assert.strictEqual(await prisma.userActionToken.count({ where: { userId: firstRegistration.body.id } }), 0)
    assert.strictEqual(fetchCalls.length, 2)

    await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'duplicate@example.org',
        password: 'original-password',
      })
      .expect(400)

    await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'duplicate@example.org',
        password: 'replacement-password',
      })
      .expect(400)

    assertAuthEmailEvent(fetchCalls[1], {
      name: 'ValidationEmailRequested',
      userId: firstRegistration.body.id,
      email: 'duplicate@example.org',
      purpose: 'emailVerification',
      signup: registrationSignup,
    })
    const { token: verificationToken } = await requestActionToken({
      userId: firstRegistration.body.id,
      purpose: 'emailVerification',
      signup: registrationSignup,
    })
    await request(app)
      .post('/email/confirm')
      .send({ token: verificationToken })
      .expect(200)

    await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'duplicate@example.org',
        password: 'replacement-password',
      })
      .expect(200)
  })

  test('POST /register rejects duplicate verified emails', async () => {
    const registration = await request(app)
      .post('/register')
      .set('X-Forwarded-For', '203.0.113.12')
      .type('json')
      .send({
        email: 'verified-duplicate@example.org',
        password: 'password123',
        signup: registrationSignup,
      })
      .expect(201)

    await prisma.user.update({
      where: { id: registration.body.id },
      data: { emailVerified: true },
    })

    const duplicateRes = await request(app)
      .post('/register')
      .set('X-Forwarded-For', '203.0.113.13')
      .type('json')
      .send({
        email: '  VERIFIED-DUPLICATE@example.org  ',
        password: 'another-password',
        signup: registrationSignup,
      })
      .expect(409)

    assert.strictEqual(duplicateRes.body.errors[0].code, 'Conflict')
    assert.strictEqual(fetchCalls.length, 1)
  })

  test('POST /register merges concurrent unverified registrations', async () => {
    const responses = await Promise.all([
      request(app)
        .post('/register')
        .set('X-Forwarded-For', '203.0.113.20')
        .type('json')
        .send({
          email: 'race@example.org',
          password: 'password123',
          signup: registrationSignup,
        }),
      request(app)
        .post('/register')
        .set('X-Forwarded-For', '203.0.113.21')
        .type('json')
        .send({
          email: 'race@example.org',
          password: 'password456',
          signup: registrationSignup,
        }),
    ])

    const statuses = responses.map(response => response.status).sort()
    assert.deepStrictEqual(statuses, [201, 201])
    assert.strictEqual(responses[0].body.id, responses[1].body.id)

    const users = await prisma.user.findMany({
      where: { email: 'race@example.org' },
    })
    assert.strictEqual(users.length, 1)
  })

  test('POST /register validates email, password, and signup context', async () => {
    const invalidEmailRes = await request(app)
      .post('/register')
      .set('X-Forwarded-For', '203.0.113.30')
      .type('json')
      .send({
        email: 'not-an-email',
        password: 'password123',
        signup: registrationSignup,
      })
      .expect(400)

    assert.strictEqual(invalidEmailRes.body.errors[0].code, 'BadRequest')

    const shortPasswordRes = await request(app)
      .post('/register')
      .set('X-Forwarded-For', '203.0.113.31')
      .type('json')
      .send({
        email: 'short-password@example.org',
        password: 'short',
        signup: registrationSignup,
      })
      .expect(400)

    assert.strictEqual(shortPasswordRes.body.errors[0].code, 'BadRequest')

    const missingSignupRes = await request(app)
      .post('/register')
      .set('X-Forwarded-For', '203.0.113.32')
      .type('json')
      .send({
        email: 'missing-signup@example.org',
        password: 'password123',
      })
      .expect(400)

    assert.strictEqual(missingSignupRes.body.errors[0].code, 'BadRequest')
    assert.strictEqual(fetchCalls.length, 0)
  })

  test('POST /token with ROPC (password grant)', async () => {
    const userId = '11111111-1111-1111-1111-111111111111'
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'test@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    const res = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'test@example.org',
        password: 'password123',
        scope: 'email offline_access social:read social:write accounting:read accounting:write notifications:read notifications:write',
      })
      .expect(200)

    assert.ok(res.body.access_token)
    assert.ok(res.body.refresh_token)
    assert.strictEqual(res.body.token_type, 'Bearer')

    const decoded = assertAccessToken(res.body.access_token, {
      subject: userId,
      clientId: 'komunitin-app',
      scope: 'email offline_access social:read social:write accounting:read accounting:write notifications:read notifications:write',
    })
    assert.strictEqual(decoded.email, 'test@example.org')
    assert.strictEqual(decoded.email_verified, true)
  })

  test('POST /token grants superadmin only to ADMIN_EMAIL', async () => {
    const passwordHash = await hashPassword('password123')
    await prisma.user.createMany({
      data: [
        {
          id: '15151515-1515-1515-1515-151515151515',
          email: 'superadmin@test.com',
          passwordHash,
          emailVerified: true,
          status: UserStatus.Active,
        },
        {
          id: '16161616-1616-1616-1616-161616161616',
          email: 'regular@test.com',
          passwordHash,
          emailVerified: true,
          status: UserStatus.Active,
        },
      ],
    })

    const adminRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'SUPERADMIN@TEST.COM',
        password: 'password123',
        scope: 'email offline_access social:read superadmin',
      })
      .expect(200)

    assert.deepStrictEqual(adminRes.body.scope.split(' '), [
      'email',
      'offline_access',
      'social:read',
      'superadmin',
    ])
    assert.strictEqual((decodeJwt(adminRes.body.access_token) as any).scope, adminRes.body.scope)

    const regularRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'regular@test.com',
        password: 'password123',
        scope: 'email offline_access social:read superadmin',
      })
      .expect(200)

    assert.strictEqual(regularRes.body.scope, 'email offline_access social:read')

    const refreshRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'refresh_token',
        client_id: 'komunitin-app',
        refresh_token: adminRes.body.refresh_token,
      })
      .expect(200)

    assert.deepStrictEqual(refreshRes.body.scope.split(' '), ['social:read', 'superadmin'])
    assert.strictEqual((decodeJwt(refreshRes.body.access_token) as any).scope, refreshRes.body.scope)

    await prisma.user.update({
      where: { id: '15151515-1515-1515-1515-151515151515' },
      data: { email: 'former-superadmin@test.com' },
    })

    const staleAdminRefreshRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'refresh_token',
        client_id: 'komunitin-app',
        refresh_token: refreshRes.body.refresh_token,
      })
      .expect(400)

    assert.strictEqual(staleAdminRefreshRes.body.error, 'invalid_grant')
  })

  test('POST /token with ROPC rejects disabled users', async () => {
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: '13131313-1313-1313-1313-131313131313',
        email: 'disabled@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Disabled,
      },
    })

    const res = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'disabled@example.org',
        password: 'password123',
      })
      .expect(400)

    assert.strictEqual(res.body.error, 'invalid_grant')
  })

  test('POST /token with refresh_token returns app JWTs with API scopes', async () => {
    const userId = '12121212-1212-1212-1212-121212121212'
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'refresh@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    const loginRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'refresh@example.org',
        password: 'password123',
        scope: 'email offline_access social:read',
      })
      .expect(200)

    const refreshRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'refresh_token',
        client_id: 'komunitin-app',
        refresh_token: loginRes.body.refresh_token,
      })
      .expect(200)

    assert.ok(refreshRes.body.access_token)
    assert.ok(refreshRes.body.refresh_token)
    assert.strictEqual(refreshRes.body.scope, 'social:read')

    assertAccessToken(refreshRes.body.access_token, {
      subject: userId,
      clientId: 'komunitin-app',
      scope: 'social:read',
    })
  })

  test('POST /token with refresh_token rejects disabled users', async () => {
    const userId = '14141414-1414-1414-1414-141414141414'
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'disabled-refresh@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    const loginRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'disabled-refresh@example.org',
        password: 'password123',
        scope: 'offline_access social:read',
      })
      .expect(200)

    await prisma.user.update({
      where: { id: userId },
      data: { status: UserStatus.Disabled },
    })

    const res = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'refresh_token',
        client_id: 'komunitin-app',
        refresh_token: loginRes.body.refresh_token,
      })
      .expect(400)

    assert.strictEqual(res.body.error, 'invalid_grant')
  })

  test('POST /token does not redeem emailed action tokens through authorization_code', async () => {
    const userId = 'abababab-abab-4bab-abab-abababababab'
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'email-action@example.org',
        passwordHash,
        emailVerified: false,
        status: UserStatus.Active,
      },
    })

    await request(app)
      .post('/reset-password')
      .type('json')
      .send({ email: 'email-action@example.org' })
      .expect(200)

    assert.strictEqual(fetchCalls.length, 1)
    assertAuthEmailEvent(fetchCalls[0], {
      name: 'PasswordResetRequested',
      userId,
      email: 'email-action@example.org',
    })
    const { token: actionToken } = await requestActionToken({ userId, purpose: 'passwordReset' })

    const res = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        client_id: 'komunitin-app',
        code: actionToken,
      })
      .expect(400)

    assert.strictEqual(res.body.error, 'invalid_request')
    assert.strictEqual(res.body.error_description, 'requested grant type is not allowed for this client')
  })

  test('POST /token with Client Credentials', async () => {
    const res = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'client_credentials',
        client_id: 'komunitin-notifications',
        client_secret: 'replace-this-with-a-secure-password',
        scope: 'email social:read accounting:read',
      })
      .expect(200)

    assert.ok(res.body.access_token)
    assert.strictEqual(res.body.token_type, 'Bearer')
    assert.strictEqual(res.body.scope, 'email social:read accounting:read')

    assertAccessToken(res.body.access_token, {
      subject: 'komunitin-notifications',
      clientId: 'komunitin-notifications',
      scope: 'email social:read accounting:read',
    })
  })

  test('POST /token issues Social client credentials with its exact scope allowlist', async () => {
    const res = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'client_credentials',
        client_id: 'komunitin-social',
        client_secret: 'komunitin-social-secret',
        scope: 'accounting:read accounting:write notifications:write',
      })
      .expect(200)

    assertAccessToken(res.body.access_token, {
      subject: 'komunitin-social',
      clientId: 'komunitin-social',
      scope: 'accounting:read accounting:write notifications:write',
    })
  })

  test('POST /token issues exact event-publisher client credentials', async () => {
    const publishers = [
      ['komunitin-auth', 'komunitin-auth-secret'],
      ['komunitin-accounting', 'komunitin-accounting-secret'],
    ] as const

    for (const [clientId, clientSecret] of publishers) {
      const res = await request(app)
        .post('/token')
        .type('form')
        .send({
          grant_type: 'client_credentials',
          client_id: clientId,
          client_secret: clientSecret,
          scope: 'notifications:write',
        })
        .expect(200)

      assertAccessToken(res.body.access_token, {
        subject: clientId,
        clientId,
        scope: 'notifications:write',
      })

      const rejected = await request(app)
        .post('/token')
        .type('form')
        .send({
          grant_type: 'client_credentials',
          client_id: clientId,
          client_secret: clientSecret,
          scope: 'notifications:read',
        })
        .expect(400)
      assert.strictEqual(rejected.body.error, 'invalid_scope')
    }
  })

  test('notification publication refreshes its service token once after 401', async () => {
    eventStatuses.push(401, 201)

    await NotificationsService.sendPasswordResetEmail(
      '00000000-0000-4000-8000-000000000001',
      'retry@example.org',
    )

    assert.strictEqual(fetchCalls.length, 2)
    assert.ok(serviceTokenRequests.length >= 1)
    assert.strictEqual(serviceTokenRequests.at(-1)!.get('scope'), 'notifications:write')
  })

  test('POST /token with Client Credentials rejects scopes outside the client allowlist', async () => {
    const res = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'client_credentials',
        client_id: 'komunitin-notifications',
        client_secret: 'replace-this-with-a-secure-password',
        scope: 'notifications:write',
      })
      .expect(400)

    assert.strictEqual(res.body.error, 'invalid_scope')
  })

  test('Client credentials tokens cannot call user endpoints', async () => {
    const tokenRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'client_credentials',
        client_id: 'komunitin-notifications',
        client_secret: 'replace-this-with-a-secure-password',
        scope: 'social:read',
      })
      .expect(200)

    const res = await request(app)
      .post('/change-email')
      .set('Authorization', `Bearer ${tokenRes.body.access_token}`)
      .send({ email: 'm2m-should-not-pass@example.org' })
      .expect(401)

    assert.strictEqual(res.body.errors[0].code, 'Unauthorized')
  })

  test('POST /action-token rejects non-notifications clients', async () => {
    const tokenRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'client_credentials',
        client_id: 'komunitin-social',
        client_secret: 'komunitin-social-secret',
        scope: 'accounting:read',
      })
      .expect(200)

    const res = await request(app)
      .post('/action-token')
      .set('Authorization', `Bearer ${tokenRes.body.access_token}`)
      .send({
        userId: '11111111-1111-1111-1111-111111111111',
        purpose: 'passwordReset',
      })
      .expect(401)

    assert.strictEqual(res.body.errors[0].code, 'Unauthorized')
  })

  test('POST /action-token creates long-lived independent unsubscribe tokens and cleans expired records', async () => {
    const userId = '25252525-2525-4525-8525-252525252525'
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'unsubscribe-token@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    const requestedAt = Date.now()
    const firstActionToken = await requestActionToken({ userId, purpose: 'unsubscribe' })

    assert.ok(firstActionToken.token)
    assert.strictEqual(firstActionToken.email, 'unsubscribe-token@example.org')

    const firstStoredToken = await prisma.userActionToken.findUnique({
      where: { tokenHash: hashToken(firstActionToken.token) },
    })
    assert.ok(firstStoredToken)
    assert.ok(firstStoredToken.expiresAt.getTime() >= requestedAt + 365 * 24 * 60 * 60 * 1000)
    assert.ok(firstStoredToken.expiresAt.getTime() <= Date.now() + 365 * 24 * 60 * 60 * 1000)

    const secondActionToken = await requestActionToken({ userId, purpose: 'unsubscribe' })
    assert.notStrictEqual(secondActionToken.token, firstActionToken.token)
    assert.strictEqual(await prisma.userActionToken.count({
      where: { userId, purpose: 'unsubscribe', usedAt: null },
    }), 2)

    await prisma.userActionToken.update({
      where: { tokenHash: hashToken(firstActionToken.token) },
      data: { expiresAt: new Date(0) },
    })
    await requestActionToken({ userId, purpose: 'unsubscribe' })

    assert.strictEqual(await prisma.userActionToken.findUnique({
      where: { tokenHash: hashToken(firstActionToken.token) },
    }), null)
    assert.strictEqual(await prisma.userActionToken.count({
      where: { userId, purpose: 'unsubscribe', usedAt: null },
    }), 2)
  })

  test('POST /action-token rejects invalid JSON bodies', async () => {
    const authRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'client_credentials',
        client_id: 'komunitin-notifications',
        client_secret: 'replace-this-with-a-secure-password',
        scope: 'email',
      })
      .expect(200)

    const res = await request(app)
      .post('/action-token')
      .set('Authorization', `Bearer ${authRes.body.access_token}`)
      .type('json')
      .send({
        userId: 'not-a-uuid',
        purpose: 'not-a-purpose',
      })
      .expect(400)

    assert.strictEqual(res.body.errors[0].code, 'BadRequest')
  })

  test('POST /action-token requires email for email change tokens', async () => {
    const userId = '28282828-2828-4828-8828-282828282828'
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'missing-email-change@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    const authRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'client_credentials',
        client_id: 'komunitin-notifications',
        client_secret: 'replace-this-with-a-secure-password',
        scope: 'email',
      })
      .expect(200)

    const res = await request(app)
      .post('/action-token')
      .set('Authorization', `Bearer ${authRes.body.access_token}`)
      .type('json')
      .send({
        userId,
        purpose: 'emailChange',
      })
      .expect(400)

    assert.strictEqual(res.body.errors[0].code, 'BadRequest')
  })

  test('deletion tokens return the member ID and remain replayable until replaced or expired', async () => {
    const user = await prisma.user.create({ data: {
      email: 'deletion-token@example.org', passwordHash: await hashPassword('password123'),
      emailVerified: true, status: UserStatus.Active,
    } })
    await requestActionToken({ userId: user.id, purpose: 'memberDeletion' }, 400)
    await requestActionToken({ userId: user.id, purpose: 'memberDeletion', memberId: 'invalid' }, 400)
    const memberId = crypto.randomUUID()
    const issue = () => requestActionToken({ userId: user.id, purpose: 'memberDeletion', memberId })
    const service = await request(app).post('/token').type('form').send({
      grant_type: 'client_credentials', client_id: 'komunitin-social',
      client_secret: 'komunitin-social-secret', scope: 'accounting:read',
    }).expect(200)
    const redeem = (token: string) =>
      request(app).post('/redeem-action-token').set('Authorization', `Bearer ${service.body.access_token}`)
        .send({ token, purpose: 'memberDeletion' })

    const replaced = await issue()
    const { token } = await issue()
    await redeem(replaced.token).expect(400)
    const password = await requestActionToken({ userId: user.id, purpose: 'passwordReset' })
    await redeem(password.token).expect(400)
    await request(app).post('/change-password').send({ token, password: 'newpassword123' }).expect(400)
    const results = await Promise.all([redeem(token).expect(200), redeem(token).expect(200)])
    const expected = { userId: user.id, email: user.email, purpose: 'memberDeletion', data: memberId }
    results.forEach(result => assert.deepStrictEqual(result.body, expected))
    const retry = await redeem(token).expect(200)
    assert.deepStrictEqual(retry.body, expected)

    const expired = await issue()
    await redeem(token).expect(400)
    await prisma.userActionToken.update({ where: { tokenHash: hashToken(expired.token) }, data: { expiresAt: new Date(0) } })
    await redeem(expired.token).expect(400)
    await prisma.user.update({ where: { id: user.id }, data: { email: user.email, emailVerified: false } })
    const unverified = await issue()
    assert.deepStrictEqual((await redeem(unverified.token).expect(200)).body, expected)
  })

  test('POST /redeem-action-token resolves unsubscribe tokens repeatedly until expiry', async () => {
    const userId = '31313131-3131-4131-8131-313131313131'
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'redeem-unsubscribe@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    const { token } = await requestActionToken({ userId, purpose: 'unsubscribe' })

    const socialTokenRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'client_credentials',
        client_id: 'komunitin-social',
        client_secret: 'komunitin-social-secret',
        scope: 'accounting:read',
      })
      .expect(200)

    const res = await request(app)
      .post('/redeem-action-token')
      .set('Authorization', `Bearer ${socialTokenRes.body.access_token}`)
      .type('json')
      .send({ token, purpose: 'unsubscribe' })
      .expect(200)

    assert.strictEqual(res.body.userId, userId)
    assert.strictEqual(res.body.email, 'redeem-unsubscribe@example.org')
    assert.strictEqual(res.body.purpose, 'unsubscribe')

    const secondRes = await request(app)
      .post('/redeem-action-token')
      .set('Authorization', `Bearer ${socialTokenRes.body.access_token}`)
      .type('json')
      .send({ token, purpose: 'unsubscribe' })
      .expect(200)

    assert.deepStrictEqual(secondRes.body, res.body)
    const storedToken = await prisma.userActionToken.findUnique({
      where: { tokenHash: hashToken(token) },
    })
    assert.ok(storedToken)
    assert.strictEqual(storedToken.usedAt, null)

    const { token: passwordResetToken } = await requestActionToken({
      userId,
      purpose: 'passwordReset',
    })
    await request(app)
      .post('/redeem-action-token')
      .set('Authorization', `Bearer ${socialTokenRes.body.access_token}`)
      .type('json')
      .send({ token: passwordResetToken, purpose: 'unsubscribe' })
      .expect(400)

    await prisma.userActionToken.update({
      where: { tokenHash: hashToken(token) },
      data: { expiresAt: new Date(0) },
    })
    await request(app)
      .post('/redeem-action-token')
      .set('Authorization', `Bearer ${socialTokenRes.body.access_token}`)
      .type('json')
      .send({ token, purpose: 'unsubscribe' })
      .expect(400)
  })

  test('POST /redeem-action-token rejects non-social clients', async () => {
    const authRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'client_credentials',
        client_id: 'komunitin-notifications',
        client_secret: 'replace-this-with-a-secure-password',
        scope: 'email',
      })
      .expect(200)

    const res = await request(app)
      .post('/redeem-action-token')
      .set('Authorization', `Bearer ${authRes.body.access_token}`)
      .type('json')
      .send({ token: 'some-token', purpose: 'unsubscribe' })
      .expect(401)

    assert.strictEqual(res.body.errors[0].code, 'Unauthorized')
  })

  test('POST /redeem-action-token refuses credential token purposes', async () => {
    const userId = '32323232-3232-4232-8232-323232323232'
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'redeem-reset@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    const { token } = await requestActionToken({ userId, purpose: 'passwordReset' })

    const socialTokenRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'client_credentials',
        client_id: 'komunitin-social',
        client_secret: 'komunitin-social-secret',
        scope: 'accounting:read',
      })
      .expect(200)

    const res = await request(app)
      .post('/redeem-action-token')
      .set('Authorization', `Bearer ${socialTokenRes.body.access_token}`)
      .type('json')
      .send({ token, purpose: 'passwordReset' })
      .expect(400)

    assert.strictEqual(res.body.errors[0].code, 'BadRequest')
  })

  test('Token-exchanged user tokens cannot call app user endpoints', async () => {
    const userId = '24242424-2424-2424-2424-242424242424'
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'service-exchanged@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    const userTokenRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'service-exchanged@example.org',
        password: 'password123',
        scope: 'accounting:read',
      })
      .expect(200)

    const exchangeRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        client_id: 'komunitin-social',
        client_secret: 'komunitin-social-secret',
        subject_token: userTokenRes.body.access_token,
        subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
        scope: 'accounting:read',
      })
      .expect(200)

    const res = await request(app)
      .post('/change-email')
      .set('Authorization', `Bearer ${exchangeRes.body.access_token}`)
      .send({ email: 'service-exchanged-new@example.org' })
      .expect(401)

    assert.strictEqual(res.body.errors[0].code, 'Unauthorized')
  })

  test('POST /token with Token Exchange', async () => {
    // 1. Seed user and generate user access token
    const userId = '22222222-2222-2222-2222-222222222222'
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'user-exchange@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    const tokenRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'user-exchange@example.org',
        password: 'password123',
        scope: 'email accounting:read accounting:write',
      })
      .expect(200)

    const subjectToken = tokenRes.body.access_token

    // 2. Perform token exchange from social client for downstream accounting access.
    const exchangeRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        client_id: 'komunitin-social',
        client_secret: 'komunitin-social-secret',
        subject_token: subjectToken,
        subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
        scope: 'accounting:read',
      })
      .expect(200)

    assert.ok(exchangeRes.body.access_token)
    
    const decoded = assertAccessToken(exchangeRes.body.access_token, {
      subject: userId,
      clientId: 'komunitin-social',
      scope: 'accounting:read',
    })
    assert.strictEqual(decoded.email, undefined)
  })

  test('POST /token lets Social preserve superadmin only through user token exchange', async () => {
    const userId = '25252525-2525-4525-8525-252525252525'
    await prisma.user.create({
      data: {
        id: userId,
        email: 'superadmin@test.com',
        passwordHash: await hashPassword('password123'),
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    const tokenRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'superadmin@test.com',
        password: 'password123',
        scope: 'accounting:write superadmin',
      })
      .expect(200)

    const exchangeRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        client_id: 'komunitin-social',
        client_secret: 'komunitin-social-secret',
        subject_token: tokenRes.body.access_token,
        subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
        scope: 'superadmin',
      })
      .expect(200)

    assertAccessToken(exchangeRes.body.access_token, {
      subject: userId,
      clientId: 'komunitin-social',
      scope: 'superadmin',
    })

    const credentialsRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'client_credentials',
        client_id: 'komunitin-social',
        client_secret: 'komunitin-social-secret',
        scope: 'superadmin',
      })
      .expect(400)

    assert.strictEqual(credentialsRes.body.error, 'invalid_scope')
  })

  test('POST /token does not delegate superadmin from a normal subject', async () => {
    const userId = '28282828-2828-4828-8828-282828282828'
    await prisma.user.create({
      data: {
        id: userId,
        email: 'normal-delegation@example.org',
        passwordHash: await hashPassword('password123'),
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    const tokenRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'normal-delegation@example.org',
        password: 'password123',
        scope: 'accounting:write superadmin',
      })
      .expect(200)

    assert.strictEqual(tokenRes.body.scope, 'accounting:write')

    const exchangeRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        client_id: 'komunitin-social',
        client_secret: 'komunitin-social-secret',
        subject_token: tokenRes.body.access_token,
        subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
        scope: 'superadmin',
      })
      .expect(400)

    assert.strictEqual(exchangeRes.body.error, 'invalid_scope')
  })

  test('POST /token with Token Exchange does not escalate scopes', async () => {
    const userId = '26262626-2626-2626-2626-262626262626'
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'limited@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    const tokenRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'limited@example.org',
        password: 'password123',
        scope: 'accounting:read',
      })
      .expect(200)

    const exchangeRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        client_id: 'komunitin-social',
        client_secret: 'komunitin-social-secret',
        subject_token: tokenRes.body.access_token,
        subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
        scope: 'accounting:read accounting:write',
      })
      .expect(200)

    const decoded = decodeJwt(exchangeRes.body.access_token) as any
    assert.strictEqual(decoded.scope, 'accounting:read')
    assert.strictEqual(decoded.email, undefined)
  })

  test('POST /token does not exchange Social notification publishing scope', async () => {
    const userId = '27272727-2727-2727-2727-272727272727'
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'cross-service@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    const tokenRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'cross-service@example.org',
        password: 'password123',
        scope: 'notifications:write',
      })
      .expect(200)

    const res = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        client_id: 'komunitin-social',
        client_secret: 'komunitin-social-secret',
        subject_token: tokenRes.body.access_token,
        subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
        scope: 'notifications:write',
      })
      .expect(400)

    assert.strictEqual(res.body.error, 'invalid_scope')
  })

  test('POST /token with Token Exchange rejects machine subject tokens', async () => {
    const clientTokenRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'client_credentials',
        client_id: 'komunitin-social',
        client_secret: 'komunitin-social-secret',
        scope: 'accounting:read',
      })
      .expect(200)

    const res = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        client_id: 'komunitin-notifications',
        client_secret: 'replace-this-with-a-secure-password',
        subject_token: clientTokenRes.body.access_token,
        subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
        scope: 'accounting:read',
      })
      .expect(400)

    assert.strictEqual(res.body.error, 'invalid_grant')
  })

  test('Password Reset and Change Flow', async () => {
    const userId = '33333333-3333-4333-8333-333333333333'
    const passwordHash = await hashPassword('old-password')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'reset-pwd@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    // 1. Request Reset
    await request(app)
      .post('/reset-password')
      .type('json')
      .send({ email: '  RESET-PWD@Example.ORG  ' })
      .expect(200)

    assert.strictEqual(fetchCalls.length, 1)
    assertAuthEmailEvent(fetchCalls[0], {
      name: 'PasswordResetRequested',
      userId,
      email: 'reset-pwd@example.org',
    })
    const { token } = await requestActionToken({ userId, purpose: 'passwordReset' })
    const { token: emailToken } = await requestActionToken({
      userId, purpose: 'emailChange', email: 'staged@example.org',
    })

    const loginRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'reset-pwd@example.org',
        password: 'old-password',
        scope: 'offline_access social:read',
      })
      .expect(200)

    // 2. Confirm Change
    await request(app)
      .post('/change-password')
      .send({ token, password: 'new-secure-password' })
      .expect(200)

    await request(app).post('/email/confirm').send({ token: emailToken }).expect(400)

    const refreshRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'refresh_token',
        client_id: 'komunitin-app',
        refresh_token: loginRes.body.refresh_token,
      })
      .expect(400)

    assert.strictEqual(refreshRes.body.error, 'invalid_grant')

    await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'reset-pwd@example.org',
        password: 'old-password',
      })
      .expect(400)

    // 3. Verify Login with new password
    await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'reset-pwd@example.org',
        password: 'new-secure-password',
      })
      .expect(200)

    await request(app)
      .post('/change-password')
      .send({ token, password: 'another-password' })
      .expect(400)
  })

  test('Older password reset tokens are invalidated when a new reset is requested', async () => {
    const userId = '37373737-3737-4373-8373-373737373737'
    const passwordHash = await hashPassword('old-password')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'stale-reset@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    await request(app)
      .post('/reset-password')
      .type('json')
      .send({ email: 'stale-reset@example.org' })
      .expect(200)

    assertAuthEmailEvent(fetchCalls[0], {
      name: 'PasswordResetRequested',
      userId,
      email: 'stale-reset@example.org',
    })
    const { token: firstToken } = await requestActionToken({ userId, purpose: 'passwordReset' })

    await request(app)
      .post('/reset-password')
      .type('json')
      .send({ email: 'stale-reset@example.org' })
      .expect(200)

    assertAuthEmailEvent(fetchCalls[1], {
      name: 'PasswordResetRequested',
      userId,
      email: 'stale-reset@example.org',
    })
    const { token: secondToken } = await requestActionToken({ userId, purpose: 'passwordReset' })
    assert.notStrictEqual(firstToken, secondToken)

    const staleResetRes = await request(app)
      .post('/change-password')
      .send({ token: firstToken, password: 'attacker-password' })
      .expect(400)

    assert.strictEqual(staleResetRes.body.errors[0].detail, 'Invalid or expired reset token')

    await request(app)
      .post('/change-password')
      .send({ token: secondToken, password: 'new-valid-password' })
      .expect(200)

    await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'stale-reset@example.org',
        password: 'new-valid-password',
      })
      .expect(200)
  })

  test('Email Change Flow', async () => {
    const userId = '44444444-4444-4444-8444-444444444444'
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'old-email@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    // 1. Get access token
    const tokenRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'old-email@example.org',
        password: 'password123',
        scope: 'offline_access social:read',
      })
      .expect(200)

    const secondTokenRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'old-email@example.org',
        password: 'password123',
        scope: 'offline_access social:read',
      })
      .expect(200)

    const accessToken = tokenRes.body.access_token

    // 2. Request Email Change
    await request(app)
      .post('/change-email')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ email: '  New-Email@Example.ORG  ' })
      .expect(200)

    assert.strictEqual(fetchCalls.length, 1)
    assertAuthEmailEvent(fetchCalls[0], {
      name: 'ValidationEmailRequested',
      userId,
      email: 'new-email@example.org',
      purpose: 'emailChange',
    })
    
    const actionToken = await requestActionToken({ userId, purpose: 'emailChange', email: '  New-Email@Example.ORG  ' })
    assert.strictEqual(actionToken.email, 'new-email@example.org')
    const token = actionToken.token
    assert.ok(token)

    // 3. Confirm Change
    await request(app)
      .post('/email/confirm')
      .send({ token })
      .expect(200)

    const reusedConfirmRes = await request(app)
      .post('/email/confirm')
      .send({ token })
      .expect(400)

    assert.strictEqual(reusedConfirmRes.body.errors[0].detail, 'Invalid or expired token')

    for (const refreshToken of [tokenRes.body.refresh_token, secondTokenRes.body.refresh_token]) {
      const refreshRes = await request(app)
        .post('/token')
        .type('form')
        .send({
          grant_type: 'refresh_token',
          client_id: 'komunitin-app',
          refresh_token: refreshToken,
        })
        .expect(400)

      assert.strictEqual(refreshRes.body.error, 'invalid_grant')
    }

    // 4. Verify user in database is updated
    const user = await prisma.user.findUnique({ where: { id: userId } })
    assert.ok(user)
    assert.strictEqual(user.email, 'new-email@example.org')
    assert.strictEqual(user.emailVerified, true)

    await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'new-email@example.org',
        password: 'password123',
      })
      .expect(200)
  })

  test('POST /change-email lets only superadmins target another user', async () => {
    const passwordHash = await hashPassword('password123')
    const targetId = '48484848-4848-4848-8848-484848484848'
    await prisma.user.createMany({
      data: ['superadmin@test.com', 'regular@test.com'].map(email => ({ email, passwordHash, emailVerified: true, status: UserStatus.Active })),
    })
    await prisma.user.create({ data: { id: targetId, email: 'lost@example.org', passwordHash, emailVerified: true, status: UserStatus.Active } })
    const login = async (username: string) => {
      const { body } = await request(app).post('/token').type('form')
        .send({ grant_type: 'password', client_id: 'komunitin-app', username, password: 'password123', scope: 'superadmin' })
        .expect(200)
      return body.access_token as string
    }
    const changeEmail = (token: string, userId = targetId) =>
      request(app).post('/change-email').auth(token, { type: 'bearer' })
        .send({ userId, email: 'recovered@example.org' })

    await changeEmail(await login('regular@test.com')).expect(403)
    const adminToken = await login('superadmin@test.com')
    await changeEmail(adminToken, crypto.randomUUID()).expect(400)
    await changeEmail(adminToken).expect(200)
    await prisma.user.update({ where: { email: 'superadmin@test.com' }, data: { email: 'former-admin@test.com' } })
    await changeEmail(adminToken).expect(403)
    assert.strictEqual(fetchCalls.length, 1)
    assertAuthEmailEvent(fetchCalls[0], { name: 'ValidationEmailRequested', userId: targetId, email: 'recovered@example.org', purpose: 'emailChange' })
  })

  test('Older email change tokens are invalidated when a new change is requested', async () => {
    const userId = '47474747-4747-4747-8747-474747474747'
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'email-change@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    const tokenRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'email-change@example.org',
        password: 'password123',
      })
      .expect(200)

    const accessToken = tokenRes.body.access_token

    await request(app)
      .post('/change-email')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ email: 'first-change@example.org' })
      .expect(200)

    assertAuthEmailEvent(fetchCalls[0], {
      name: 'ValidationEmailRequested',
      userId,
      email: 'first-change@example.org',
      purpose: 'emailChange',
    })
    const firstActionToken = await requestActionToken({ userId, purpose: 'emailChange', email: 'first-change@example.org' })
    assert.strictEqual(firstActionToken.email, 'first-change@example.org')
    const firstToken = firstActionToken.token
    assert.ok(firstToken)

    await request(app)
      .post('/change-email')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ email: 'second-change@example.org' })
      .expect(200)

    assertAuthEmailEvent(fetchCalls[1], {
      name: 'ValidationEmailRequested',
      userId,
      email: 'second-change@example.org',
      purpose: 'emailChange',
    })
    const secondActionToken = await requestActionToken({ userId, purpose: 'emailChange', email: 'second-change@example.org' })
    assert.strictEqual(secondActionToken.email, 'second-change@example.org')
    const secondToken = secondActionToken.token
    assert.ok(secondToken)
    assert.notStrictEqual(firstToken, secondToken)

    const staleConfirmRes = await request(app)
      .post('/email/confirm')
      .send({ token: firstToken })
      .expect(400)

    assert.strictEqual(staleConfirmRes.body.errors[0].detail, 'Invalid or expired token')

    await request(app)
      .post('/email/confirm')
      .send({ token: secondToken })
      .expect(200)

    const user = await prisma.user.findUnique({ where: { id: userId } })
    assert.ok(user)
    assert.strictEqual(user.email, 'second-change@example.org')
    assert.strictEqual(user.emailVerified, true)
  })

  test('Resend Validation Flow', async () => {
    const userId = '55555555-5555-4555-8555-555555555555'
    const signup = {
      type: 'group',
      name: 'Resent Group Admin',
      language: 'ca',
    }
    await prisma.user.create({
      data: {
        id: userId,
        email: 'unverified@example.org',
        passwordHash: 'dummy',
        emailVerified: false,
        status: UserStatus.Active,
      },
    })
    await requestActionToken({ userId, purpose: 'emailVerification', signup })

    // Request resend validation
    await request(app)
      .post('/resend-validation')
      .type('json')
      .send({ email: 'unverified@example.org' })
      .expect(200)

    assert.strictEqual(fetchCalls.length, 1)
    assertAuthEmailEvent(fetchCalls[0], {
      name: 'ValidationEmailRequested',
      userId,
      email: 'unverified@example.org',
      purpose: 'emailVerification',
      signup,
    })
  })

  test('Initial email verification is idempotent only while its token is valid', async () => {
    const userId = '66666666-6666-4666-8666-666666666666'
    const passwordHash = await hashPassword('password123')
    const signup = {
      type: 'member',
      name: 'Verified Member',
      language: 'en',
      groupCode: 'TEST',
    }
    await prisma.user.create({
      data: {
        id: userId,
        email: 'verify-me@example.org',
        passwordHash,
        emailVerified: false,
        status: UserStatus.Active,
      },
    })

    await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'verify-me@example.org',
        password: 'password123',
        scope: 'offline_access social:read',
      })
      .expect(400)

    await request(app)
      .post('/resend-validation')
      .type('json')
      .send({ email: 'verify-me@example.org' })
      .expect(200)

    assertAuthEmailEvent(fetchCalls[0], {
      name: 'ValidationEmailRequested',
      userId,
      email: 'verify-me@example.org',
      purpose: 'emailVerification',
    })
    const { token } = await requestActionToken({ userId, purpose: 'emailVerification', signup })

    const confirmRes = await request(app)
      .post('/email/confirm')
      .send({ token })
      .expect(200)

    assert.deepStrictEqual(confirmRes.body, {
      id: userId,
      email: 'verify-me@example.org',
      emailVerified: true,
      signup,
    })

    const user = await prisma.user.findUnique({ where: { id: userId } })
    assert.ok(user)
    assert.strictEqual(user.email, 'verify-me@example.org')
    assert.strictEqual(user.emailVerified, true)

    const reusedConfirmRes = await request(app)
      .post('/email/confirm')
      .send({ token })
      .expect(200)

    assert.deepStrictEqual(reusedConfirmRes.body, confirmRes.body)

    await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'verify-me@example.org',
        password: 'password123',
      })
      .expect(200)

    await prisma.user.update({
      where: { id: userId },
      data: { email: 'changed-after-verification@example.org' },
    })

    const staleEmailRes = await request(app)
      .post('/email/confirm')
      .send({ token })
      .expect(400)

    assert.strictEqual(staleEmailRes.body.errors[0].detail, 'Invalid or expired token')

    await prisma.user.update({
      where: { id: userId },
      data: { email: 'verify-me@example.org', emailVerified: false },
    })

    const unverifiedUserRes = await request(app)
      .post('/email/confirm')
      .send({ token })
      .expect(400)

    assert.strictEqual(unverifiedUserRes.body.errors[0].detail, 'Invalid or expired token')

    await prisma.user.update({
      where: { id: userId },
      data: { emailVerified: true },
    })
    await prisma.userActionToken.updateMany({
      where: { userId, purpose: 'emailVerification' },
      data: { expiresAt: new Date(0) },
    })

    const expiredConfirmRes = await request(app)
      .post('/email/confirm')
      .send({ token })
      .expect(400)

    assert.strictEqual(expiredConfirmRes.body.errors[0].detail, 'Invalid or expired token')
  })

  test('Expired unused email verification tokens remain invalid', async () => {
    const userId = '68686868-6868-4868-8868-686868686868'
    await prisma.user.create({
      data: {
        id: userId,
        email: 'expired-verification@example.org',
        passwordHash: 'dummy',
        emailVerified: false,
        status: UserStatus.Active,
      },
    })
    const { token } = await requestActionToken({ userId, purpose: 'emailVerification' })
    await prisma.userActionToken.updateMany({
      where: { userId, purpose: 'emailVerification' },
      data: { expiresAt: new Date(0) },
    })

    const confirmRes = await request(app)
      .post('/email/confirm')
      .send({ token })
      .expect(400)

    assert.strictEqual(confirmRes.body.errors[0].detail, 'Invalid or expired token')
  })

  test('Email change invalidates pending password reset and email verification tokens', async () => {
    const userId = '67676767-6767-4676-8676-676767676767'
    const passwordHash = await hashPassword('password123')
    await prisma.user.create({
      data: {
        id: userId,
        email: 'mixed-actions@example.org',
        passwordHash,
        emailVerified: true,
        status: UserStatus.Active,
      },
    })

    const loginRes = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'mixed-actions@example.org',
        password: 'password123',
      })
      .expect(200)

    await request(app)
      .post('/change-email')
      .set('Authorization', `Bearer ${loginRes.body.access_token}`)
      .send({ email: 'mixed-actions-new@example.org' })
      .expect(200)

    assertAuthEmailEvent(fetchCalls[0], {
      name: 'ValidationEmailRequested',
      userId,
      email: 'mixed-actions-new@example.org',
      purpose: 'emailChange',
    })
    const emailActionToken = await requestActionToken({ userId, purpose: 'emailChange', email: 'mixed-actions-new@example.org' })
    assert.strictEqual(emailActionToken.email, 'mixed-actions-new@example.org')
    const emailToken = emailActionToken.token
    assert.ok(emailToken)

    await request(app)
      .post('/reset-password')
      .type('json')
      .send({ email: 'mixed-actions@example.org' })
      .expect(200)

    assertAuthEmailEvent(fetchCalls[1], {
      name: 'PasswordResetRequested',
      userId,
      email: 'mixed-actions@example.org',
    })
    const { token: passwordToken } = await requestActionToken({ userId, purpose: 'passwordReset' })
    assert.ok(passwordToken)
    const { token: verificationToken } = await requestActionToken({ userId, purpose: 'emailVerification' })

    await request(app)
      .post('/email/confirm')
      .send({ token: emailToken })
      .expect(200)

    await request(app)
      .post('/change-password')
      .send({ token: passwordToken, password: 'new-password123' })
      .expect(400)

    await request(app).post('/email/confirm').send({ token: verificationToken }).expect(400)

    await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'mixed-actions-new@example.org',
        password: 'password123',
      })
      .expect(200)

    const freshReset = await requestActionToken({ userId, purpose: 'passwordReset' })
    assert.strictEqual(freshReset.email, 'mixed-actions-new@example.org')
    await request(app).post('/change-password')
      .send({ token: freshReset.token, password: 'new-password123' }).expect(200)
  })

  test('POST /token with ROPC fails on invalid credentials', async () => {
    const res = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'password',
        client_id: 'komunitin-app',
        username: 'nonexistent@example.org',
        password: 'wrongpassword',
      })
      .expect(400)

    assert.strictEqual(res.body.error, 'invalid_grant')
  })

  test('POST /token fails with unknown client', async () => {
    const res = await request(app)
      .post('/token')
      .type('form')
      .send({
        grant_type: 'client_credentials',
        client_id: 'unknown-client',
        client_secret: 'does-not-matter',
      })
      .expect(401) // oidc-provider normally returns 401 for invalid client Auth
  })

  test('Middleware rejects missing authorization header', async () => {
    const res = await request(app)
      .post('/change-email')
      .send({ email: 'should-fail@example.org' })
      .expect(401)
    
    assert.strictEqual(res.body.errors[0].code, 'Unauthorized')
  })

  test('Internal errors do not leak implementation details', async () => {
    const express = (await import('express')).default
    const { errorHandler } = await import('../src/server/errors')
    const testApp = express()
    testApp.get('/test-500', (req: any, res: any, next: any) => next(new Error('secret implementation detail')))
    testApp.use(errorHandler)
    
    const res = await request(testApp)
      .get('/test-500')
      .expect(500)

    assert.strictEqual(res.body.errors[0].code, 'InternalError')
    assert.strictEqual(res.body.errors[0].detail, 'Internal Error')
    assert.strictEqual(res.body.errors.length, 1)
  })

  test('Middleware rejects invalid token', async () => {
    const res = await request(app)
      .post('/change-email')
      .set('Authorization', 'Bearer invalid.token.here')
      .send({ email: 'should-fail@example.org' })
      .expect(401)
    
    assert.strictEqual(res.body.errors[0].code, 'Unauthorized')
  })

  test('Rate limiting triggers on too many requests', async () => {
    // RATE_LIMIT_MAX_ATTEMPTS is 100 by default
    for (let i = 0; i < 105; i++) {
        const res = await request(app)
          .post('/reset-password')
          .type('json')
          .send({ email: 'ratelimit@example.org' })
        
        if (res.status === 429) {
          assert.strictEqual(res.body.errors[0].code, 'TooManyRequests')
          return
        }
    }
    assert.fail('Rate limit was not triggered after 105 requests')
  })
})
