import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 10,
  duration: '15s',
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<250'],
  },
};

const BASE_URL = __ENV.AEGIS_URL || 'http://localhost:3000';

export default function () {
  const convId = `k6-vu-${__VU}`;
  const msgId = `k6-${__VU}-${__ITER}-${Date.now()}`;

  const payload = JSON.stringify({
    channel: 'webchat',
    channelMessageId: msgId,
    conversationId: convId,
    userId: `user-${__VU}`,
    text: 'Qual o valor do curso de Engenharia de Dados?',
  });

  const res = http.post(`${BASE_URL}/api/v1/messages`, payload, {
    headers: { 'Content-Type': 'application/json' },
  });

  check(res, {
    'status is 202 accepted': (r) => r.status === 202,
  });

  const health = http.get(`${BASE_URL}/health`);
  check(health, {
    'health is 200': (r) => r.status === 200,
  });

  sleep(0.1);
}
