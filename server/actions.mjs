// 播放控制动作的唯一来源：method/path 用于映射上游 REST，schema 用于入参白名单校验。
// 对齐 TSMusicBot docs/API.md 的 /api/player/:botId/* 端点。
const S = {
  query: { type: 'string', max: 200, required: true },
  platform: { type: 'platform' },
  song: { type: 'song', required: true },
  songId: { type: 'string', max: 200, required: true },
  playlistId: { type: 'string', max: 200, required: true },
  albumId: { type: 'string', max: 200, required: true },
  volume: { type: 'int', min: 0, max: 100, required: true },
  mode: { type: 'enum', values: ['seq', 'loop', 'random', 'rloop'], required: true },
  position: { type: 'number', min: 0, max: 86400, required: true },
  index: { type: 'int', min: 0, max: 100000, required: true }
};

export const ACTIONS = {
  play: { method: 'POST', path: '/play', schema: { query: S.query, platform: S.platform } },
  add: { method: 'POST', path: '/add', schema: { query: S.query, platform: S.platform } },
  'play-song': { method: 'POST', path: '/play-song', schema: { song: S.song } },
  'play-now-song': { method: 'POST', path: '/play-now-song', schema: { song: S.song } },
  'play-next-song': { method: 'POST', path: '/play-next-song', schema: { song: S.song } },
  'add-song': { method: 'POST', path: '/add-song', schema: { song: S.song } },
  'add-by-id': { method: 'POST', path: '/add-by-id', schema: { songId: S.songId, platform: S.platform } },
  'play-playlist': { method: 'POST', path: '/play-playlist', schema: { playlistId: S.playlistId, platform: S.platform } },
  'play-album': { method: 'POST', path: '/play-album', schema: { albumId: S.albumId, platform: S.platform } },
  playlist: { method: 'POST', path: '/playlist', schema: { playlistId: S.playlistId, platform: S.platform } },
  fm: { method: 'POST', path: '/fm', schema: { platform: S.platform } },
  pause: { method: 'POST', path: '/pause', schema: {} },
  resume: { method: 'POST', path: '/resume', schema: {} },
  next: { method: 'POST', path: '/next', schema: {} },
  prev: { method: 'POST', path: '/prev', schema: {} },
  stop: { method: 'POST', path: '/stop', schema: {} },
  clear: { method: 'POST', path: '/clear', schema: {} },
  volume: { method: 'POST', path: '/volume', schema: { volume: S.volume } },
  mode: { method: 'POST', path: '/mode', schema: { mode: S.mode } },
  seek: { method: 'POST', path: '/seek', schema: { position: S.position } },
  'play-at': { method: 'POST', path: '/play-at', schema: { index: S.index } },
  'queue-delete': { method: 'DELETE', path: '/queue/:index', schema: { index: S.index } }
};

export const PROFILE_FIELDS = [
  'avatarEnabled', 'descriptionEnabled', 'nicknameEnabled',
  'awayStatusEnabled', 'channelDescEnabled', 'nowPlayingMsgEnabled'
];
