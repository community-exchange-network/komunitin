import { describe, it, beforeEach } from "node:test";
import assert from "node:assert";
import { http, HttpResponse } from "msw";
import { createMember, createUser, db, getUserIdForMember } from "../../mocks/db";
import { AUTH_URL, SOCIAL_URL } from "../../mocks/handlers"
import { createEvent, setupNotificationsTest } from "./utils";

const { put, email, server } = setupNotificationsTest({ useWorker: true });

const createUserAndMember = (groupCode: string) => {
  const member = createMember({ groupCode });
  const userId = getUserIdForMember(member.id);
  const user = db.users.find(u => u.id === userId)!;
  return { member, user };
};

describe('User emails', () => {
  beforeEach(() => {
    email.reset();
  });

  it('uses the signup language for the validation email', async () => {
    const { user } = createUserAndMember('GRP1');
    const eventData = createEvent('ValidationEmailRequested', {
      code: 'GRP1',
      user: user.id,
      data: {
        user: user.id,
        email: user.attributes.email,
        purpose: 'emailVerification',
        signup: { type: 'member', name: 'New Member', language: 'ca', groupCode: 'GRP1' },
      },
    });

    await put(eventData);

    assert.strictEqual(email.sentEmails.length, 1, 'Should send exactly one validation email');
    const msg = email.lastEmail();

    // Sent to the correct user's email address
    assert.strictEqual(msg.to, user.attributes.email);

    assert.equal(msg.subject, "Confirma el teu correu i registra't a Group GRP1")
    assert.ok(msg.text.includes('Completa el registre'))

    // HTML contains the public email confirmation URL and purpose-bound token.
    const expectedUrl = '/confirm-email?token=mock-emailVerification-token';
    assert.ok(msg.html.includes(expectedUrl), 'HTML should contain signup URL with token');

    // Plain text (auto-converted from HTML) also carries the link
    assert.ok(msg.text?.includes(expectedUrl), 'Plain text should contain signup URL with token');
  });

  it('uses the saved language for password resets without a group', async () => {
    const { user } = createUserAndMember('GRP1')
    user.attributes.language = 'es-ES'
    await put(createEvent('PasswordResetRequested', {
      code: null,
      user: user.id,
      data: { user: user.id, email: user.attributes.email },
    }))

    const message = email.lastEmail()
    assert.equal(message.to, user.attributes.email)
    assert.ok(message.subject.includes('Restablece tu contraseña'))
    assert.ok(message.text.includes('Restablecer contraseña'))
  })

  it('still sends the reset email in English if the language is unavailable', async () => {
    const { user } = createUserAndMember('GRP1');
    server!.use(http.get(`${SOCIAL_URL}/users/:id`, () => new HttpResponse(null, { status: 503 }), { once: true }))
    const eventData = createEvent('PasswordResetRequested', {
      code: 'GRP1',
      user: user.id,
      data: { user: user.id, email: user.attributes.email },
    });

    await put(eventData);

    assert.strictEqual(email.sentEmails.length, 1, 'Should send exactly one reset password email');
    const msg = email.lastEmail();

    // Sent to the correct user's email address
    assert.strictEqual(msg.to, user.attributes.email);

    // Subject mentions the group name
    assert.ok(
      msg.subject.includes('Group GRP1'),
      `Subject should contain group name. Got: "${msg.subject}"`
    );

    // Label
    assert.ok(msg.html.includes('Reset password'))
    assert.ok(msg.text.includes('Reset password'))

    // HTML contains the reset password CTA URL with auth token
    const expectedUrl = '/set-password?token=mock-passwordReset-token';
    assert.ok(msg.html.includes(expectedUrl), 'HTML should contain reset password URL with token');

    // Plain text (auto-converted from HTML) also carries the link
    assert.ok(msg.text?.includes(expectedUrl), 'Plain text should contain reset password URL with token');
    
  });

  it('sends a member deletion link using a purpose-bound token and the existing message template', async () => {
    const { user, member } = createUserAndMember('GRP1');
    member.attributes.name = '<b>Member</b>';
    let tokenRequest: unknown;
    server!.use(http.post(`${AUTH_URL}/action-token`, async ({ request }) => {
      tokenRequest = await request.json();
      return HttpResponse.json({ token: 'delete-member-token', email: user.attributes.email });
    }));
    await put({ ...createEvent('MemberDeletionRequested', { code: 'GRP1', user: user.id,
      data: { user: user.id, memberId: member.id },
    }), source: 'social' });
    assert.deepStrictEqual(tokenRequest, {
      userId: user.id, purpose: 'memberDeletion',
      memberId: member.id,
    });
    assert.strictEqual(email.sentEmails.length, 1);
    const message = email.lastEmail();
    assert.strictEqual(message.to, user.attributes.email);
    assert.ok(message.subject.includes('Confirm deletion'));
    assert.ok(message.text.includes('Group GRP1'));
    assert.ok(message.text.includes('<b>Member</b>'));
    assert.ok(!message.html.includes('<b>Member</b>'));
    assert.match(message.html, /(&lt;|&#x3C;|&#60;)b/);
    assert.ok(message.text.includes(`/groups/GRP1/members/${member.id}/delete?token=delete-member-token`));
  });

  it('should send welcome email when member joins', async () => {
    const { member, user } = createUserAndMember('GRP1');
    const eventData = createEvent('MemberJoined', { code: 'GRP1', user: user.id, data: { member: member.id } });

    await put(eventData);

    assert.strictEqual(email.sentEmails.length, 1, 'Should send exactly one welcome email');
    const msg = email.lastEmail();

    assert.strictEqual(msg.to, user.attributes.email);

    assert.ok(
      msg.subject.includes('Welcome to Group GRP1!'),
      `Subject should contain welcome title. Got: "${msg.subject}"`
    );

    assert.ok(msg.html.includes('Welcome'));
    assert.ok(msg.text?.includes('Welcome'));

    const expectedMainUrl = '/home';
    assert.ok(msg.html.includes(expectedMainUrl), 'HTML should contain welcome main CTA URL');
    assert.ok(msg.text?.includes(expectedMainUrl), 'Plain text should contain welcome main CTA URL');

    const expectedSecondaryUrl = '/groups/GRP1';
    assert.ok(msg.html.includes(expectedSecondaryUrl), 'HTML should contain group URL');
    assert.ok(msg.text?.includes(expectedSecondaryUrl), 'Plain text should contain group URL');
  });

  it('should send validation email without group code', async () => {
    const user = createUser({ id: 'user-no-group', email: 'user-no-group@example.com' });
    const signup = { type: 'group' as const, name: 'New Group Admin', language: 'en' };
    let actionTokenRequest: unknown;
    assert.ok(server);
    server.use(http.post(`${AUTH_URL}/action-token`, async ({ request }) => {
      actionTokenRequest = await request.json();
      return HttpResponse.json({ token: 'group-validation-token', email: user.attributes.email });
    }));
    const eventData = createEvent('ValidationEmailRequested', {
      code: null,
      user: user.id,
      data: {
        user: user.id,
        email: user.attributes.email,
        purpose: 'emailVerification',
        signup,
      },
    });

    await put(eventData);
    
    assert.strictEqual(email.sentEmails.length, 1, 'Should send exactly one validation email');
    const msg = email.lastEmail();
    assert.strictEqual(msg.to, user.attributes.email);

    assert.ok(
      msg.text.includes('/confirm-email?token=group-validation-token'),
      'Validation email without group code should contain a public confirmation URL'
    );
    assert.deepStrictEqual(actionTokenRequest, {
      userId: user.id,
      purpose: 'emailVerification',
      signup,
    });

    assert.ok(
      msg.text.includes('Confirm your email'),
      'Validation email without group code should have correct subject and content'
    );

  })
});
