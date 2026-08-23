/**
 * Sisipkan cek X-API-Key pada workflow Endpoint Custom Tool.
 * Jalankan: node scripts/add-webhook-auth.js
 */
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'workflows', 'Endpoint-Custom-Tool.local.json');
const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
const wf = Array.isArray(raw) ? raw[0] : raw;

const ifNode = {
  parameters: {
    conditions: {
      options: {
        caseSensitive: true,
        leftValue: '',
        typeValidation: 'strict',
        version: 2,
      },
      conditions: [
        {
          id: 'webhook-api-key-ok',
          leftValue:
            "={{ $env.WEBHOOK_AUTH_ENABLED === 'false' || $env.WEBHOOK_AUTH_ENABLED === '0' || !$env.WEBHOOK_API_KEY || ($json.headers['x-api-key'] || $json.headers['X-API-Key'] || '') === $env.WEBHOOK_API_KEY || ($json.headers.authorization || $json.headers.Authorization || '') === ('Bearer ' + $env.WEBHOOK_API_KEY) }}",
          rightValue: true,
          operator: {
            type: 'boolean',
            operation: 'true',
            singleValue: true,
          },
        },
      ],
      combinator: 'and',
    },
    options: {},
  },
  type: 'n8n-nodes-base.if',
  typeVersion: 2.2,
  position: [-1008, 144],
  id: 'webhook-api-key-if-001',
  name: 'If API Key Valid',
};

const denyNode = {
  parameters: {
    respondWith: 'text',
    responseBody: 'Unauthorized',
    options: {
      responseCode: 401,
    },
  },
  type: 'n8n-nodes-base.respondToWebhook',
  typeVersion: 1.5,
  position: [-800, 320],
  id: 'webhook-api-key-deny-001',
  name: 'Respond Unauthorized',
};

wf.nodes = wf.nodes.filter(
  (n) => !['If API Key Valid', 'Respond Unauthorized'].includes(n.name),
);
wf.nodes.push(ifNode, denyNode);

wf.connections.Webhook = {
  main: [[{ node: 'If API Key Valid', type: 'main', index: 0 }]],
};
wf.connections['If API Key Valid'] = {
  main: [
    [{ node: 'AI Agent', type: 'main', index: 0 }],
    [{ node: 'Respond Unauthorized', type: 'main', index: 0 }],
  ],
};

const out = Array.isArray(raw) ? [wf] : wf;
fs.writeFileSync(file, JSON.stringify(out, null, 2));
console.log('Patched', file);
