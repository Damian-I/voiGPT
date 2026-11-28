// No behaviour of its own: it only stores this server's variables (see src/variables.js).
export default {
  id: 'variables',
  name: 'Variables',
  alwaysOn: true,
  description: 'Values you set once for this server and reuse as {name} in simple responses and Twitch notifications, for example a variable called twitch holding your channel name.',
  schema: [
    {
      key: 'items', label: 'Variables', type: 'list', inline: true, addLabel: '+ Add variable',
      help: 'Names use letters, numbers and underscores. Type {name} in a message to use one. Built-in placeholders like {user} and {server} can’t be replaced.',
      default: [{ name: 'twitch', value: '' }],
      fields: [
        { key: 'name', label: 'Name', type: 'text', placeholder: 'twitch' },
        { key: 'value', label: 'Value', type: 'text', placeholder: 'yourchannel' },
      ],
    },
  ],
  async start() {},
  async stop() {},
  getStatus: () => ({ running: true, error: null }),
};
