// End-to-end test of parent <-> teacher messaging: editing / deleting one's own messages,
// and a parent or a teacher deleting a conversation on their side only.
// Needs a running API whose database holds database/schema.sql + database/seed-demo.sql.
// Usage: API_URL=http://localhost:3000/api node test/e2e/messages.e2e.mjs
const A = process.env.API_URL || 'http://localhost:3000/api';
const results = [];
const check = (label, cond, extra = '') => results.push(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? '  — ' + extra : ''}`);
async function call(method, path, token, body) {
  const res = await fetch(A + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
}
let up = false;
for (let i = 0; i < 60 && !up; i++) {
  try { up = (await fetch(A + '/health')).ok; } catch { await new Promise(r => setTimeout(r, 1000)); }
}
if (!up) { console.error('API not reachable at ' + A); process.exit(1); }

const login = async (identifier, password) => (await call('POST', '/auth/login', null, { identifier, password })).json.token;
const parent = await login('asma.belkahla@excellence.tn', 'Parent123!');
const teacher = await login('teacher@excellence.tn', 'Teacher123!');
const stamp = Date.now();

// 1. The parent writes to the teacher of Yakine (cls-2a).
let r = await call('POST', '/messages/conversations', parent, { studentId: 'std-yakine-chaabane', teacherId: 'usr-teacher-1', body: `Bonjour ${stamp}` });
check('parent starts a conversation', r.status === 201, r.json?.message);
const convId = r.json.id;
const parentMsg = r.json.messages.find(m => m.body === `Bonjour ${stamp}`);
check('the new message is marked as mine and not edited', parentMsg?.from_me === true && parentMsg?.edited_at === null);

// 2. Edit my own message.
r = await call('PATCH', `/messages/conversations/${convId}/messages/${parentMsg.id}`, parent, { body: `  Bonjour corrigé ${stamp}  ` });
const edited = r.json?.messages?.find(m => m.id === parentMsg.id);
check('parent edits their own message', r.status === 200 && edited?.body === `Bonjour corrigé ${stamp}` && !!edited?.edited_at, r.json?.message);
r = await call('PATCH', `/messages/conversations/${convId}/messages/${parentMsg.id}`, parent, { body: '   ' });
check('an empty edit is refused', r.status === 400);

// 3. The teacher cannot touch the parent's message.
r = await call('PATCH', `/messages/conversations/${convId}/messages/${parentMsg.id}`, teacher, { body: 'piraté' });
check('teacher cannot edit a parent message', r.status === 403);
r = await call('DELETE', `/messages/conversations/${convId}/messages/${parentMsg.id}`, teacher);
check('teacher cannot delete a parent message', r.status === 403);

// 4. The teacher answers with a note, edits its category, then deletes a message of theirs.
r = await call('POST', `/messages/conversations/${convId}/messages`, teacher, { body: `Note ${stamp}`, kind: 'note', category: 'travail' });
const note = r.json.messages.find(m => m.body === `Note ${stamp}`);
r = await call('PATCH', `/messages/conversations/${convId}/messages/${note.id}`, teacher, { body: `Note revue ${stamp}`, category: 'encouragement' });
const editedNote = r.json?.messages?.find(m => m.id === note.id);
check('teacher edits their note and its category', editedNote?.body === `Note revue ${stamp}` && editedNote?.category === 'encouragement');
r = await call('POST', `/messages/conversations/${convId}/messages`, teacher, { body: `Erreur ${stamp}` });
const mistake = r.json.messages.find(m => m.body === `Erreur ${stamp}`);
r = await call('DELETE', `/messages/conversations/${convId}/messages/${mistake.id}`, teacher);
check('teacher deletes their own message', r.status === 200 && !r.json.messages.some(m => m.id === mistake.id));
r = await call('DELETE', `/messages/conversations/${convId}/messages/${mistake.id}`, teacher);
check('deleting it twice gives 404', r.status === 404);

// 5. The parent deletes the conversation on their side only.
r = await call('DELETE', `/messages/conversations/${convId}`, parent);
check('parent deletes the conversation on their side', r.status === 200);
r = await call('GET', '/messages/conversations', parent);
check('it left the parent list', r.status === 200 && !r.json.some(c => c.id === convId));
r = await call('GET', `/messages/conversations/${convId}`, parent);
check('its history is hidden for the parent', r.status === 200 && r.json.messages.length === 0);
r = await call('GET', `/messages/conversations/${convId}`, teacher);
check('the teacher still sees the whole history', r.json.messages.some(m => m.id === parentMsg.id) && r.json.messages.some(m => m.id === note.id));

// 6. A new message from the teacher brings the thread back, with only the new message.
r = await call('POST', `/messages/conversations/${convId}/messages`, teacher, { body: `Nouveau ${stamp}` });
r = await call('GET', '/messages/conversations', parent);
const back = r.json.find(c => c.id === convId);
check('a newer message brings the thread back to the parent', !!back && back.unread === 1, JSON.stringify(back?.unread));
r = await call('GET', `/messages/conversations/${convId}`, parent);
check('only the new message is visible to the parent', r.json.messages.length === 1 && r.json.messages[0].body === `Nouveau ${stamp}`);

// 7. The teacher deletes it on their side too; the parent keeps their history.
r = await call('DELETE', `/messages/conversations/${convId}`, teacher);
check('teacher deletes the conversation on their side', r.status === 200);
r = await call('GET', '/messages/conversations', teacher);
check('it left the teacher list', !r.json.some(c => c.id === convId));
r = await call('GET', `/messages/conversations/${convId}`, teacher);
check('its history is hidden for the teacher', r.json.messages.length === 0);
r = await call('GET', `/messages/conversations/${convId}`, parent);
check('the parent still sees their messages', r.json.messages.length === 1);
r = await call('POST', `/messages/conversations/${convId}/messages`, parent, { body: `Retour ${stamp}` });
r = await call('GET', '/messages/conversations', teacher);
check('a parent reply brings the thread back to the teacher', r.json.find(c => c.id === convId)?.unread === 1);

// 8. An unknown (or someone else's) conversation cannot be deleted.
r = await call('DELETE', '/messages/conversations/conv-inexistante', teacher);
check('deleting an unknown conversation gives 404', r.status === 404);

console.log(results.join('\n'));
const failed = results.filter(l => l.startsWith('FAIL')).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
