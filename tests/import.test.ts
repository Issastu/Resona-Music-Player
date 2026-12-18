import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  audioOutputPlan,
  buildFfmpegAudioArgs,
  buildStem,
  buildYtDlpDownloadArgs,
  buildYtDlpProbeArgs,
  describeError,
  describeNetError,
  extFromMime,
  ffmpegCodecArgs,
  filenameFromContentDisposition,
  formatEta,
  formatSpeed,
  httpStatusMessage,
  isPostDownloadProcessor,
  isReservedWindowsName,
  mapFfmpegError,
  mapYtDlpError,
  mapYtDlpInfo,
  mediaExtFromUrl,
  mediaMimeType,
  numberedFileName,
  parseFfmpegAudioCodec,
  parseFfmpegDuration,
  parseFfmpegProgressLine,
  parseHttpUrl,
  parsePercent,
  parseYtDlpLine,
  sanitizeFileName,
  splitFileName,
  summarizeFailures,
  titleFromUrl,
  uniqueFileName,
  ytDlpOutputTemplate,
  ytDlpUpdateHint
} from '../src/main/import/helpers.ts'
import { expandMediaPaths, isInside, placeFile } from '../src/main/import/fsutil.ts'

const MEDIA = ['mp3', 'wav', 'flac', 'aac', 'm4a', 'm4b', 'ogg', 'oga', 'opus', 'weba', 'mp4', 'm4v', 'webm', 'mkv', 'mov']

describe('sanitizeFileName', () => {
  test('replaces or strips characters Windows forbids', () => {
    const out = sanitizeFileName('AC/DC: "Back" <In> Black?*|')
    assert.equal(out, "AC-DC - 'Back' In Black-")
    assert.doesNotMatch(out, /[<>:"/\\|?*]/)
  })

  test('removes control and bidi-override characters', () => {
    assert.equal(sanitizeFileName('a\u0000b\tc\u202Ed\u0085e'), 'a b c d e')
  })

  test('trims leading dots and trailing dots/spaces', () => {
    assert.equal(sanitizeFileName('  ...hidden  '), 'hidden')
    assert.equal(sanitizeFileName('Song. . '), 'Song')
    assert.equal(sanitizeFileName('Song...'), 'Song')
  })

  test('never returns a reserved device name', () => {
    assert.equal(sanitizeFileName('CON'), '_CON')
    assert.equal(sanitizeFileName('nul'), '_nul')
    assert.equal(sanitizeFileName('com1'), '_com1')
    assert.equal(sanitizeFileName('LPT9'), '_LPT9')
    assert.equal(sanitizeFileName('aux.txt'), '_aux.txt')
    assert.equal(sanitizeFileName('Console'), 'Console')
    assert.equal(isReservedWindowsName('PRN.mp3'), true)
    assert.equal(isReservedWindowsName('Prince'), false)
  })

  test('falls back when nothing is left', () => {
    assert.equal(sanitizeFileName(''), 'Untitled')
    assert.equal(sanitizeFileName('???'), 'Untitled')
    assert.equal(sanitizeFileName(' . . '), 'Untitled')
    assert.equal(sanitizeFileName('', 'Track'), 'Track')
    assert.equal(sanitizeFileName('', 'nul'), '_nul')
  })

  test('caps the length at 150 without splitting surrogate pairs', () => {
    assert.equal(sanitizeFileName('a'.repeat(300)).length, 150)
    const emoji = sanitizeFileName('a' + '😀'.repeat(100))
    assert.ok(emoji.length <= 150)
    assert.ok(emoji.isWellFormed())
    // A dot left at the cut is trimmed again.
    assert.equal(sanitizeFileName('a'.repeat(149) + '.bcd'), 'a'.repeat(149))
  })

  test('keeps ordinary Unicode', () => {
    assert.equal(sanitizeFileName('Björk – Jóga'), 'Björk – Jóga')
    assert.equal(sanitizeFileName('坂本龍一 - Merry Christmas'), '坂本龍一 - Merry Christmas')
  })
})

describe('buildStem', () => {
  test('"Artist - Title"', () => {
    assert.equal(buildStem('Artist', 'Title'), 'Artist - Title')
    assert.equal(buildStem('', 'Title'), 'Title')
    assert.equal(buildStem('Artist', ''), 'Artist')
    assert.equal(buildStem('', ''), 'Untitled')
    assert.equal(buildStem('', '', 'Example'), 'Example')
  })

  test('does not repeat an artist already in the title', () => {
    assert.equal(buildStem('Daft Punk', 'Daft Punk - One More Time'), 'Daft Punk - One More Time')
    assert.equal(buildStem('daft punk', 'Daft Punk – One More Time'), 'Daft Punk – One More Time')
    assert.equal(buildStem('Daft', 'Daft Punk - One More Time'), 'Daft - Daft Punk - One More Time')
  })

  test('sanitises the result', () => {
    assert.equal(buildStem('A/B', 'C:D'), 'A-B - C - D')
  })
})

describe('unique file names', () => {
  test('numbered names', () => {
    assert.equal(numberedFileName('song', 'mp3', 1), 'song.mp3')
    assert.equal(numberedFileName('song', 'mp3', 2), 'song (2).mp3')
    assert.equal(numberedFileName('song', '', 3), 'song (3)')
  })

  test('first free name', () => {
    const taken = new Set(['song.mp3', 'song (2).mp3'])
    assert.equal(
      uniqueFileName('Song', 'mp3', (n) => taken.has(n.toLowerCase())),
      'Song (3).mp3'
    )
    assert.equal(
      uniqueFileName('other', 'mp3', (n) => taken.has(n)),
      'other.mp3'
    )
    assert.throws(() => uniqueFileName('x', 'mp3', () => true, 5))
  })

  test('splitFileName', () => {
    assert.deepEqual(splitFileName('a.b.MP3'), { stem: 'a.b', ext: 'mp3' })
    assert.deepEqual(splitFileName('.hidden'), { stem: '.hidden', ext: '' })
    assert.deepEqual(splitFileName('noext'), { stem: 'noext', ext: '' })
    assert.deepEqual(splitFileName('trailing.'), { stem: 'trailing.', ext: '' })
  })

  test('yt-dlp output templates escape %', () => {
    const t = ytDlpOutputTemplate(join('C:', 'Music', '100%'), 'Song 50%')
    assert.ok(t.endsWith('Song 50%%.%(ext)s'), t)
    assert.ok(t.includes('100%%'), t)
  })
})

describe('yt-dlp output parsing', () => {
  test('progress lines', () => {
    const ev = parseYtDlpLine('RESONA_PROGRESS  42.3%|   1.23MiB/s|00:12')
    assert.equal(ev?.type, 'progress')
    if (ev?.type !== 'progress') return
    assert.ok(Math.abs((ev.progress ?? 0) - 0.423) < 1e-9)
    assert.equal(ev.speed, '1.23MiB/s')
    assert.equal(ev.eta, '00:12')
  })

  test('unknown values become null', () => {
    assert.deepEqual(parseYtDlpLine('RESONA_PROGRESS   1.0%| Unknown B/s|Unknown'), {
      type: 'progress',
      progress: 0.01,
      speed: null,
      eta: null
    })
    assert.deepEqual(parseYtDlpLine('RESONA_PROGRESS NA|NA|NA'), { type: 'progress', progress: null, speed: null, eta: null })
    assert.deepEqual(parseYtDlpLine('RESONA_PROGRESS Unknown %|N/A|None'), { type: 'progress', progress: null, speed: null, eta: null })
    assert.deepEqual(parseYtDlpLine('RESONA_PROGRESS 100.0%|180.34KiB/s|NA'), { type: 'progress', progress: 1, speed: '180.34KiB/s', eta: null })
  })

  test('ANSI colour codes and prefixes are tolerated', () => {
    const ev = parseYtDlpLine('[download] RESONA_PROGRESS \u001b[0;94m 42.3%\u001b[0m|\u001b[0;32m2.00MiB/s\u001b[0m|\u001b[0;33m00:03\u001b[0m')
    assert.equal(ev?.type, 'progress')
    if (ev?.type !== 'progress') return
    assert.ok(Math.abs((ev.progress ?? 0) - 0.423) < 1e-9)
    assert.equal(ev.speed, '2.00MiB/s')
    assert.equal(ev.eta, '00:03')
  })

  test('parsePercent', () => {
    assert.equal(parsePercent(' 50%'), 0.5)
    assert.equal(parsePercent('120%'), 1)
    assert.equal(parsePercent('12,5%'), 0.125)
    assert.equal(parsePercent(''), null)
    assert.equal(parsePercent('NA'), null)
  })

  test('post-processor, file, info and error lines', () => {
    assert.deepEqual(parseYtDlpLine('RESONA_PP ExtractAudio|started'), { type: 'postprocess', name: 'ExtractAudio', status: 'started' })
    assert.deepEqual(parseYtDlpLine('[ExtractAudio] Destination: media.mp3'), { type: 'postprocess', name: 'ExtractAudio', status: 'started' })
    // %(filepath)j escapes non-ASCII, so the Windows console code page can't mangle it.
    assert.deepEqual(parseYtDlpLine('RESONA_FILE "C:\\\\Music\\\\caf\\u00e9.m4a"'), { type: 'file', path: 'C:\\Music\\café.m4a' })
    assert.deepEqual(parseYtDlpLine(String.raw`RESONA_FILE "C:\\Music\\caf\u00e9.m4a"`), { type: 'file', path: 'C:\\Music\\café.m4a' })
    assert.deepEqual(parseYtDlpLine('RESONA_FILE /tmp/x.m4a'), { type: 'file', path: '/tmp/x.m4a' })
    assert.equal(parseYtDlpLine('RESONA_FILE NA'), null)
    assert.deepEqual(parseYtDlpLine('RESONA_INFO {"title": "T", "uploader": "U"}'), { type: 'info', info: { title: 'T', uploader: 'U' } })
    assert.deepEqual(parseYtDlpLine('ERROR: [youtube] abc: Private video'), { type: 'error', message: '[youtube] abc: Private video' })
    assert.equal(parseYtDlpLine('[youtube] abc: Downloading webpage'), null)
    assert.equal(parseYtDlpLine('   '), null)
  })

  test('only post-download processors switch to "processing"', () => {
    assert.equal(isPostDownloadProcessor('ThumbnailsConvertor'), false)
    assert.equal(isPostDownloadProcessor('ExtractAudio'), true)
    assert.equal(isPostDownloadProcessor('Metadata'), true)
    assert.equal(isPostDownloadProcessor('MoveFiles'), true)
  })
})

describe('yt-dlp error mapping', () => {
  const cases: [string, RegExp][] = [
    ['ERROR: Unsupported URL: https://example.com/', /isn’t supported/],
    [
      "ERROR: [youtube] x: Private video. Sign in if you've been granted access to this video. Use --cookies-from-browser or --cookies for the authentication.",
      /private or unavailable/
    ],
    ['ERROR: [youtube] x: Video unavailable. This video has been removed by the uploader', /private or unavailable/],
    ['ERROR: [youtube] x: Video unavailable. The uploader has not made this video available in your country', /region/],
    ['ERROR: [youtube] x: This video is DRM protected', /DRM/],
    ['ERROR: [youtube] x: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.', /not a bot/],
    ['ERROR: [youtube] x: Sign in to confirm your age. This video may be inappropriate for some users.', /age-restricted/],
    ['ERROR: [youtube] x: Join this channel to get access to members-only content like this video', /signed-in or paid/],
    ['ERROR: [youtube] x: This live event will begin in 3 hours.', /hasn’t started/],
    ['ERROR: unable to download video data: HTTP Error 403: Forbidden', /HTTP 403/],
    ['ERROR: unable to download video data: HTTP Error 429: Too Many Requests', /limiting requests/],
    ['ERROR: [generic] x: Unable to download webpage: HTTP Error 404: Not Found', /private or unavailable/],
    [
      "ERROR: [generic] x: Unable to download webpage: HTTPSConnection(host='nope.invalid', port=443): Failed to resolve 'nope.invalid' ([Errno 11001] getaddrinfo failed)",
      /Couldn’t reach the site/
    ],
    ['WARNING: something\nERROR: Postprocessing: ffprobe and ffmpeg not found. Please install or provide the path using --ffmpeg-location', /ffmpeg is required/],
    ['ERROR: [youtube] x: Requested format is not available. Use --list-formats for a list of available formats', /No downloadable audio/],
    [
      'ERROR: [wikimedia.org] x.ogg: Unable to extract video info; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template. Confirm you are on the latest version using  yt-dlp -U',
      /No media could be found/
    ]
  ]
  for (const [stderr, expected] of cases) {
    test(stderr.slice(0, 70), () => assert.match(mapYtDlpError(stderr), expected))
  }

  test('unknown errors keep yt-dlp’s message without the extractor prefix', () => {
    assert.equal(mapYtDlpError('ERROR: [site] id123: Something odd happened'), 'Something odd happened.')
    assert.equal(mapYtDlpError(''), 'yt-dlp failed without saying why.')
    assert.ok(mapYtDlpError('ERROR: ' + 'x'.repeat(500)).length <= 161)
  })
})

describe('yt-dlp arguments', () => {
  const base = { url: 'https://example.org/watch?v=1', output: join('C:', 'tmp', 'media.%(ext)s'), ffmpegLocation: join('C:', 'ffmpeg', 'bin') }
  const after = (args: string[], flag: string): string | undefined => args[args.indexOf(flag) + 1]

  test('common flags', () => {
    const args = buildYtDlpDownloadArgs({ ...base, format: 'm4a', quality: 'best' })
    for (const flag of ['--ignore-config', '--no-playlist', '--newline', '--progress', '--no-mtime', '--embed-metadata', '--write-thumbnail', '-x']) {
      assert.ok(args.includes(flag), flag)
    }
    assert.equal(after(args, '--progress-template'), 'download:RESONA_PROGRESS %(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s')
    assert.ok(args.includes('after_move:RESONA_FILE %(filepath)j'))
    assert.equal(after(args, '--convert-thumbnails'), 'jpg')
    assert.equal(after(args, '--ffmpeg-location'), base.ffmpegLocation)
    assert.equal(after(args, '-o'), base.output)
    assert.deepEqual(args.slice(-2), ['--', base.url])
  })

  test('formats and qualities', () => {
    const orig = buildYtDlpDownloadArgs({ ...base, format: 'original', quality: '192' })
    assert.equal(after(orig, '-f'), 'bestaudio/best')
    assert.equal(after(orig, '--audio-format'), 'best')
    assert.ok(!orig.includes('--audio-quality'))

    const mp3 = buildYtDlpDownloadArgs({ ...base, format: 'mp3', quality: '192' })
    assert.equal(after(mp3, '--audio-format'), 'mp3')
    assert.equal(after(mp3, '--audio-quality'), '192K')

    const m4a = buildYtDlpDownloadArgs({ ...base, format: 'm4a', quality: 'best' })
    assert.equal(after(m4a, '--audio-format'), 'm4a')
    assert.equal(after(m4a, '--audio-quality'), '0')
    assert.equal(after(m4a, '-f'), 'bestaudio[ext=m4a]/bestaudio/best')

    assert.equal(after(buildYtDlpDownloadArgs({ ...base, format: 'ogg', quality: '128' }), '--audio-format'), 'vorbis')
    assert.equal(after(buildYtDlpDownloadArgs({ ...base, format: 'opus', quality: '320' }), '--audio-format'), 'opus')
    const flac = buildYtDlpDownloadArgs({ ...base, format: 'flac', quality: '320' })
    assert.equal(after(flac, '--audio-format'), 'flac')
    assert.ok(!flac.includes('--audio-quality'))
    assert.equal(after(buildYtDlpDownloadArgs({ ...base, format: 'wav', quality: 'best' }), '--audio-format'), 'wav')
  })

  test('never passes cookies, credentials or circumvention flags', () => {
    for (const format of ['original', 'mp3', 'm4a', 'opus', 'ogg', 'flac', 'wav'] as const) {
      const args = buildYtDlpDownloadArgs({ ...base, format, quality: 'best' })
      for (const a of args.slice(0, -1)) assert.doesNotMatch(a, /cookie|geo-bypass|username|password|netrc|unplayable|ap-mso|ap-username|video-password/i)
    }
    const probe = buildYtDlpProbeArgs('https://example.org/x')
    assert.ok(probe.includes('-J') && probe.includes('--flat-playlist') && probe.includes('--no-warnings'))
    assert.deepEqual(probe.slice(-2), ['--', 'https://example.org/x'])
  })

  test('no ffmpeg location when unknown', () => {
    assert.ok(!buildYtDlpDownloadArgs({ ...base, ffmpegLocation: null, format: 'mp3', quality: 'best' }).includes('--ffmpeg-location'))
  })
})

describe('probe mapping', () => {
  test('playlists: entries capped at 500, URLs validated, durations in ms', () => {
    const entries = [
      { url: 'abc123', webpage_url: 'https://site.example/v/abc123', title: 'From webpage_url', duration: 12.5 },
      { url: 'not-a-url' },
      ...Array.from({ length: 600 }, (_, i) => ({ url: `https://site.example/v/${i}`, title: `T${i}` }))
    ]
    const { probe } = mapYtDlpInfo({ _type: 'playlist', title: 'Mix', uploader: 'Someone', extractor_key: 'Site', entries }, 'https://site.example/list')
    assert.equal(probe.kind, 'playlist')
    assert.equal(probe.title, 'Mix')
    assert.equal(probe.entries.length, 500)
    assert.deepEqual(probe.entries[0], { url: 'https://site.example/v/abc123', title: 'From webpage_url', durationMs: 12500 })
    assert.equal(probe.entries[1].durationMs, null)
    assert.equal(probe.extractor, 'Site')
  })

  test('media: track/artist fallbacks, thumbnail https only', () => {
    const m = mapYtDlpInfo(
      { title: 'Video title', track: 'Track', artists: ['A', 'B'], uploader: 'U', album: 'Al', duration: 61.2, extractor_key: 'Youtube', thumbnail: 'https://i.example/t.jpg' },
      'https://u'
    )
    assert.equal(m.probe.kind, 'media')
    assert.equal(m.probe.title, 'Track')
    assert.equal(m.probe.artist, 'A, B')
    assert.equal(m.probe.album, 'Al')
    assert.equal(m.probe.durationMs, 61200)
    assert.equal(m.probe.thumbnail, null)
    assert.equal(m.thumbnailUrl, 'https://i.example/t.jpg')

    const n = mapYtDlpInfo({ title: 'T', channel: 'C', thumbnail: 'http://insecure/t.jpg', thumbnails: [{ url: 'https://a/1.jpg' }, { url: 'https://a/2.jpg' }] }, 'https://u')
    assert.equal(n.probe.artist, 'C')
    assert.equal(n.thumbnailUrl, 'https://a/2.jpg')
    assert.equal(n.probe.album, '')
    assert.equal(n.probe.durationMs, null)
  })

  test('flags DRM and live streams', () => {
    assert.equal(mapYtDlpInfo({ title: 'x', _has_drm: true }, 'https://u').hasDrm, true)
    assert.equal(mapYtDlpInfo({ title: 'x', is_live: true }, 'https://u').liveStatus, 'live')
    assert.equal(mapYtDlpInfo({ title: 'x', live_status: 'is_upcoming' }, 'https://u').liveStatus, 'upcoming')
    assert.equal(mapYtDlpInfo({ title: 'x', live_status: 'was_live' }, 'https://u').liveStatus, null)
    assert.throws(() => mapYtDlpInfo(null, 'https://u'))
  })
})

describe('URLs and MIME types', () => {
  test('only http(s) links are accepted', () => {
    for (const bad of ['', '   ', 'file:///C:/music/a.mp3', 'javascript:alert(1)', 'ftp://host/a.mp3', 'C:\\music\\a.mp3', 'data:audio/mp3;base64,AAAA', 'https://user:pw@host/a.mp3', 'not a url']) {
      assert.throws(() => parseHttpUrl(bad), bad)
    }
    assert.equal(parseHttpUrl('  https://example.com/a b.mp3 ').href, 'https://example.com/a%20b.mp3')
    assert.equal(parseHttpUrl('example.com/song.mp3').href, 'https://example.com/song.mp3')
    assert.equal(parseHttpUrl('HTTP://Example.com').href, 'http://example.com/')
  })

  test('media MIME detection ignores playlists/manifests', () => {
    assert.equal(mediaMimeType('audio/mpeg; charset=binary'), 'audio/mpeg')
    assert.equal(mediaMimeType('Video/MP4'), 'video/mp4')
    assert.equal(mediaMimeType('application/ogg'), 'application/ogg')
    assert.equal(mediaMimeType('application/vnd.apple.mpegurl'), null)
    assert.equal(mediaMimeType('audio/x-mpegurl'), null)
    assert.equal(mediaMimeType('application/dash+xml'), null)
    assert.equal(mediaMimeType('text/html'), null)
    assert.equal(mediaMimeType(null), null)
  })

  test('extensions from MIME and URL', () => {
    assert.equal(extFromMime('audio/mp4'), 'm4a')
    assert.equal(extFromMime('audio/x-flac'), 'flac')
    assert.equal(extFromMime('video/webm; codecs=vp9'), 'webm')
    assert.equal(extFromMime('application/octet-stream'), null)
    assert.equal(mediaExtFromUrl('https://x.example/a/Song.MP3?dl=1#t', MEDIA), 'mp3')
    assert.equal(mediaExtFromUrl('https://x.example/page.html', MEDIA), null)
    assert.equal(mediaExtFromUrl('https://x.example/', MEDIA), null)
  })

  test('titles from URLs and Content-Disposition', () => {
    assert.equal(titleFromUrl('https://upload.wikimedia.org/wikipedia/commons/c/c8/Example.ogg'), 'Example')
    assert.equal(titleFromUrl('https://x.example/My%20Song.mp3'), 'My Song')
    assert.equal(titleFromUrl('https://x.example/My_Great_Song.ogg'), 'My Great Song')
    assert.equal(titleFromUrl('https://x.example/'), 'x.example')
    assert.equal(filenameFromContentDisposition('attachment; filename="a b.mp3"'), 'a b.mp3')
    assert.equal(filenameFromContentDisposition("attachment; filename*=UTF-8''caf%C3%A9.mp3"), 'café.mp3')
    assert.equal(filenameFromContentDisposition('attachment; filename=../../evil.mp3'), 'evil.mp3')
    assert.equal(filenameFromContentDisposition('inline'), null)
    assert.equal(filenameFromContentDisposition(null), null)
  })
})

describe('ffmpeg helpers', () => {
  test('encoder arguments per format', () => {
    assert.deepEqual(ffmpegCodecArgs('mp3', 'best'), { args: ['-c:a', 'libmp3lame', '-q:a', '0', '-id3v2_version', '3'], ext: 'mp3' })
    assert.deepEqual(ffmpegCodecArgs('mp3', '192').args.slice(0, 4), ['-c:a', 'libmp3lame', '-b:a', '192k'])
    assert.deepEqual(ffmpegCodecArgs('m4a', 'best').args.slice(0, 4), ['-c:a', 'aac', '-b:a', '256k'])
    assert.deepEqual(ffmpegCodecArgs('m4a', '128').args.slice(0, 4), ['-c:a', 'aac', '-b:a', '128k'])
    assert.deepEqual(ffmpegCodecArgs('opus', 'best'), { args: ['-c:a', 'libopus', '-b:a', '192k'], ext: 'opus' })
    assert.deepEqual(ffmpegCodecArgs('ogg', 'best'), { args: ['-c:a', 'libvorbis', '-q:a', '6'], ext: 'ogg' })
    assert.deepEqual(ffmpegCodecArgs('ogg', '256'), { args: ['-c:a', 'libvorbis', '-b:a', '256k'], ext: 'ogg' })
    assert.deepEqual(ffmpegCodecArgs('flac', '320'), { args: ['-c:a', 'flac'], ext: 'flac' })
    assert.deepEqual(ffmpegCodecArgs('wav', 'best'), { args: ['-c:a', 'pcm_s16le'], ext: 'wav' })
  })

  test('"original" stream-copies into a fitting container, else m4a 256k', () => {
    assert.deepEqual(audioOutputPlan('original', 'best', 'aac'), { args: ['-c:a', 'copy', '-movflags', '+faststart'], ext: 'm4a' })
    assert.deepEqual(audioOutputPlan('original', 'best', 'opus'), { args: ['-c:a', 'copy'], ext: 'opus' })
    assert.equal(audioOutputPlan('original', 'best', 'vorbis').ext, 'ogg')
    assert.equal(audioOutputPlan('original', 'best', 'mp3').ext, 'mp3')
    assert.equal(audioOutputPlan('original', 'best', 'flac').ext, 'flac')
    assert.deepEqual(audioOutputPlan('original', '128', 'ac3'), ffmpegCodecArgs('m4a', 'best'))
    assert.deepEqual(audioOutputPlan('mp3', '128', 'aac'), ffmpegCodecArgs('mp3', '128'))
  })

  test('command line maps the first audio stream only', () => {
    const args = buildFfmpegAudioArgs('in.mp4', 'out.m4a', ['-c:a', 'copy'])
    assert.equal(args[args.indexOf('-i') + 1], 'in.mp4')
    assert.equal(args[args.indexOf('-map') + 1], '0:a:0')
    assert.ok(args.includes('-vn'))
    assert.equal(args.at(-1), 'out.m4a')
  })

  test('parses ffmpeg output', () => {
    const stderr = [
      "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'clip.mp4':",
      '  Duration: 00:03:21.45, start: 0.000000, bitrate: 1234 kb/s',
      '  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p, 160x120, 10 fps',
      '  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, mono, fltp, 69 kb/s (default)'
    ].join('\n')
    assert.equal(parseFfmpegAudioCodec(stderr), 'aac')
    assert.equal(parseFfmpegAudioCodec('  Stream #0:0: Audio: vorbis, 44100 Hz, mono, fltp, 80 kb/s'), 'vorbis')
    assert.equal(parseFfmpegAudioCodec('  Stream #0:0: Video: h264'), null)
    assert.equal(parseFfmpegDuration(stderr), 201450)
    assert.equal(parseFfmpegDuration('Duration: N/A, bitrate: N/A'), null)
    assert.equal(parseFfmpegProgressLine('out_time_us=6104000'), 6104)
    assert.equal(parseFfmpegProgressLine('out_time_ms=6104000'), 6104)
    assert.equal(parseFfmpegProgressLine('out_time=00:00:06.104000'), 6104)
    assert.equal(parseFfmpegProgressLine('out_time=N/A'), null)
    assert.equal(parseFfmpegProgressLine('progress=end'), null)
    assert.equal(mapFfmpegError("Stream map '0:a:0' matches no streams.", 1), 'This file has no audio track.')
    assert.match(mapFfmpegError('x.mp4: Invalid data found when processing input', 1), /damaged/)
  })
})

describe('messages and formatting', () => {
  test('speed and ETA', () => {
    assert.equal(formatSpeed(500), '500 B/s')
    assert.equal(formatSpeed(1536), '1.5 KiB/s')
    assert.equal(formatSpeed(150 * 1024 * 1024), '150 MiB/s')
    assert.equal(formatSpeed(0), null)
    assert.equal(formatSpeed(Number.NaN), null)
    assert.equal(formatEta(42), '00:42')
    assert.equal(formatEta(187), '03:07')
    assert.equal(formatEta(3723), '1:02:03')
    assert.equal(formatEta(-1), null)
    assert.equal(formatEta(Number.POSITIVE_INFINITY), null)
  })

  test('failure summaries', () => {
    assert.equal(summarizeFailures([]), null)
    assert.equal(summarizeFailures([{ name: 'a.mp3', reason: 'not found' }]), '1 file could not be imported: a.mp3 (not found)')
    const many = summarizeFailures(Array.from({ length: 5 }, (_, i) => ({ name: `${i}.mp3`, reason: 'Permission denied.' })))
    assert.equal(many, '5 files could not be imported: 0.mp3 (Permission denied); 1.mp3 (Permission denied); 2.mp3 (Permission denied); and 2 more')
  })

  test('error descriptions', () => {
    assert.equal(describeError(Object.assign(new Error('x'), { code: 'ENOSPC' })), 'The disk is full.')
    assert.equal(describeError(new Error('Custom message.')), 'Custom message.')
    assert.equal(describeError(undefined), 'Something went wrong.')
    assert.match(describeNetError('net::ERR_NAME_NOT_RESOLVED'), /Couldn’t reach/)
    assert.match(describeNetError('The operation was aborted due to timeout'), /too long/)
    assert.match(httpStatusMessage(404), /not found/)
    assert.match(httpStatusMessage(503), /Try again later/)
  })

  test('update hints for yt-dlp copies Resona did not install', () => {
    assert.match(
      ytDlpUpdateHint('C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Packages\\yt-dlp.yt-dlp_Microsoft.Winget.Source_8wekyb3d8bbwe\\yt-dlp.exe', 'system', 'win32'),
      /winget upgrade yt-dlp/
    )
    assert.match(ytDlpUpdateHint('C:\\Users\\me\\scoop\\shims\\yt-dlp.exe', 'system', 'win32'), /scoop update yt-dlp/)
    assert.match(ytDlpUpdateHint('C:\\Users\\me\\AppData\\Local\\Programs\\Python\\Python312\\Scripts\\yt-dlp.exe', 'system', 'win32'), /pip install -U yt-dlp/)
    assert.match(ytDlpUpdateHint('/opt/homebrew/bin/yt-dlp', 'system', 'darwin'), /brew upgrade yt-dlp/)
    assert.match(ytDlpUpdateHint('D:\\tools\\yt-dlp.exe', 'custom', 'win32'), /selected in Settings/)
  })
})

describe('filesystem helpers', () => {
  const root = mkdtempSync(join(tmpdir(), 'resona-import-test-'))
  const write = (p: string, data: string): void => {
    mkdirSync(join(p, '..'), { recursive: true })
    writeFileSync(p, data)
  }
  const numbered = (stem: string, ext: string) => (n: number) => numberedFileName(stem, ext, n)

  test('copy never overwrites and keeps the source', async () => {
    const src = join(root, 'copy-src', 'a.mp3')
    const dest = join(root, 'copy-dest')
    write(src, 'new')
    write(join(dest, 'a.mp3'), 'existing')
    const out = await placeFile(src, dest, numbered('a', 'mp3'), { keepSource: true })
    assert.equal(out, join(dest, 'a (2).mp3'))
    assert.equal(readFileSync(out, 'utf8'), 'new')
    assert.equal(readFileSync(join(dest, 'a.mp3'), 'utf8'), 'existing')
    assert.ok(existsSync(src))
  })

  test('move never overwrites and removes the source', async () => {
    const src = join(root, 'move-src', 'b.mp3')
    const dest = join(root, 'move-dest')
    write(src, 'moved')
    write(join(dest, 'b.mp3'), 'one')
    write(join(dest, 'b (2).mp3'), 'two')
    const out = await placeFile(src, dest, numbered('b', 'mp3'), { keepSource: false })
    assert.equal(out, join(dest, 'b (3).mp3'))
    assert.equal(readFileSync(out, 'utf8'), 'moved')
    assert.equal(readFileSync(join(dest, 'b.mp3'), 'utf8'), 'one')
    assert.equal(readFileSync(join(dest, 'b (2).mp3'), 'utf8'), 'two')
    assert.ok(!existsSync(src))
  })

  test('isInside', () => {
    assert.equal(isInside(join(root, 'a', 'b.mp3'), root), true)
    assert.equal(isInside(root, root), true)
    assert.equal(isInside(join(root, '..', 'x.mp3'), root), false)
    assert.equal(isInside(root + '-sibling', root), false)
    assert.equal(isInside('C:\\Music\\A\\b.mp3', 'c:\\music', 'win32'), process.platform === 'win32')
  })

  test('expands folders recursively in natural order, skipping hidden and non-media files', async () => {
    const lib = join(root, 'lib')
    for (const f of ['b.mp3', 'a.mp3', '10.mp3', '2.mp3', 'notes.txt', join('sub', 'c.flac'), join('.hidden', 'x.mp3')]) write(join(lib, f), 'x')
    const txt = join(root, 'lib', 'notes.txt')
    const { files, skipped } = await expandMediaPaths([lib, join(lib, 'a.mp3'), join(root, 'missing.mp3'), txt], (p) => /\.(mp3|flac)$/i.test(p))
    assert.deepEqual(
      files.map((f) => f.slice(lib.length + 1)),
      ['2.mp3', '10.mp3', 'a.mp3', 'b.mp3', join('sub', 'c.flac')]
    )
    assert.deepEqual(
      skipped.map((s) => s.reason),
      ['not found', 'not a supported audio or video file']
    )
  })

  test('cleanup', () => {
    rmSync(root, { recursive: true, force: true })
  })
})
