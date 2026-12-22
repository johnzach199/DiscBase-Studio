import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import initSqlJs from 'sql.js';
import {
  areAlbumsIdentical,
  buildCatalogExportSheets,
  buildWorkbookMatrix,
  computeAlbumStats,
  computeSongSeconds,
  createEmptyAlbum,
  createEmptySong,
  createSampleTemplateAlbum,
  deduplicateAlbumBatch,
  findDuplicateAlbum,
  formatCatalogDateTime,
  formatSecondsAsTime,
  getAlbumActivityInfo,
  matchesAlbumSearch,
  normalizeExecutionType,
  parseDbTimestamp,
  parseDelimitedText,
  parseSpreadsheetRows,
  parseWorkbookSheetsToAlbums,
  safeHttpUrl,
  SONG_EXECUTION_OPTIONS,
  toElot743Greeklish,
  validateAlbum,
} from './catalogMath';
import { buildNumbersBuffer, inspectNumbersInternals } from '../../server/numbersCodec';
import { CatalogDatabase } from '../../server/db';

test('computeSongSeconds and formatSecondsAsTime compute durations accurately', () => {
  assert.equal(computeSongSeconds(2, 50), 170);
  assert.equal(computeSongSeconds(0, 52), 52);
  assert.equal(computeSongSeconds(null, 30), 30);
  assert.equal(formatSecondsAsTime(170), '02:50');
  assert.equal(formatSecondsAsTime(3640), '1:00:40');
});

test('validateAlbum rejects missing title/catalog and invalid seconds', () => {
  const album = createEmptyAlbum();
  const res = validateAlbum(album);
  assert.equal(res.valid, false);
  assert.ok(res.errors.length >= 2);

  album.album_title = 'ΖΩΝΤΑΝΑ ΣΤΑ ΑΡΑΧΩΒΙΤΙΚΑ';
  album.catalog_number = 'GM 4314';
  album.songs[0].title_gr = 'Ο ΛΙΟΥΛΙΟΣ';
  album.songs[0].duration_min = 2;
  album.songs[0].duration_sec = 50;
  assert.equal(validateAlbum(album).valid, true);

  album.songs[0].duration_sec = 75;
  assert.equal(validateAlbum(album).valid, false);
});

test('parseSpreadsheetRows accurately parses 4314.txt tab-delimited sheet', () => {
  const filePath = path.resolve(process.cwd(), 'public/assets/aistudio/4314_ed51755c.txt');
  const raw = fs.readFileSync(filePath, 'utf-8');
  const rows = raw.split(/\r?\n/).map((line) => line.split('\t'));
  const parsed = parseSpreadsheetRows(rows);

  assert.equal(parsed.label, 'GM');
  assert.equal(parsed.format, 'CD');
  assert.equal(parsed.catalog_number, 'GM 4314');
  assert.equal(parsed.barcode, '5205299033028');
  assert.equal(parsed.album_title, 'ΖΩΝΤΑΝΑ ΣΤΑ ΑΡΑΧΩΒΙΤΙΚΑ');
  assert.equal(parsed.album_artist, 'ΔΙΑΦΟΡΟΙ');
  assert.equal(parsed.album_music_category, 'Δημοτικα');
  assert.equal(parsed.producer, 'ΑΝΔΡΕΑΣ ΣΤΑΜΑΤΕΛΑΤΟΣ');
  assert.equal(parsed.physical_product_web_link, 'https://www.generalmusic.gr/shop/dimotika/zontana-sta-arachobitika/');

  assert.equal(parsed.songs.length, 28);
  assert.equal(parsed.musicians.length, 5);
  assert.equal(parsed.musicians[0].role, 'Κλαρίνο');
  assert.equal(parsed.musicians[0].name, 'ΚΩΣΤΑΣ ΑΡΙΣΤΟΠΟΥΛΟΣ');

  const stats = computeAlbumStats(parsed.songs);
  assert.equal(stats.totalSeconds, 3640);
  assert.equal(stats.fullTrackCount, 21);
  assert.equal(stats.potPouriCount, 7);
});

test('parseSpreadsheetRows accurately parses 4128.txt tab-delimited sheet', () => {
  const filePath = path.resolve(process.cwd(), 'public/assets/aistudio/4128_c22d6e72.txt');
  const raw = fs.readFileSync(filePath, 'utf-8');
  const rows = raw.split(/\r?\n/).map((line) => line.split('\t'));
  const parsed = parseSpreadsheetRows(rows);

  assert.equal(parsed.catalog_number, 'GM 4128');
  assert.equal(parsed.barcode, '5205299000808');
  assert.equal(parsed.album_title, 'ΤΑ ΧΟΡΕΥΤΙΚΑ - (ΔΙΟΡΘΩΤΙΚΟ)');
  assert.equal(parsed.album_artist, 'ΑΝΝΟΥΛΑ ΤΣΑΧΑΛΟΥ');
  assert.equal(parsed.producer, 'ΑΝΔΡΕΑΣ ΣΤΑΜΑΤΕΛΑΤΟΣ');
  assert.equal(parsed.production_company, 'GENERAL MUSIC');

  assert.equal(parsed.songs.length, 21);
  assert.equal(parsed.musicians.length, 5);

  const stats = computeAlbumStats(parsed.songs);
  assert.equal(stats.totalSeconds, 3425);
  assert.equal(stats.fullTrackCount, 16);
  assert.equal(stats.potPouriCount, 5);
});

test('buildWorkbookMatrix round-trips through parseSpreadsheetRows cleanly', () => {
  const album = createEmptyAlbum();
  album.catalog_number = 'GM 9001';
  album.barcode = '5205299999999';
  album.label = 'GM';
  album.format = 'CD';
  album.album_artist = 'TEST ARTIST';
  album.album_title = 'TEST ALBUM';
  album.album_music_category = 'Δημοτικα';
  album.producer = 'TEST PRODUCER';
  album.physical_product_web_link = 'https://example.com/cd';
  album.musicians = [
    { role: 'Κλαρίνο', name: 'ΚΩΣΤΑΣ', tracks: '1,3,5,6α,7', sort_order: 0 },
    { role: 'Βιολί', name: 'ΝΙΚΟΣ', tracks: null, sort_order: 1 },
  ];

  const s1 = createEmptySong(0);
  s1.track_no = '1';
  s1.title_gr = 'ΤΡΑΓΟΥΔΙ 1';
  s1.title_en = 'Song 1';
  s1.duration_min = 3;
  s1.duration_sec = 15;
  s1.full_track = true;
  s1.pot_pouri = false;
  s1.isrc_code = 'GRGM12600001';
  album.songs = [s1];

  const matrix = buildWorkbookMatrix(album);
  const parsed = parseSpreadsheetRows(matrix);

  assert.equal(parsed.catalog_number, 'GM 9001');
  assert.equal(parsed.barcode, '5205299999999');
  assert.equal(parsed.album_title, 'TEST ALBUM');
  assert.equal(parsed.songs.length, 1);
  assert.equal(parsed.songs[0].title_gr, 'ΤΡΑΓΟΥΔΙ 1');
  assert.equal(parsed.songs[0].total_seconds, 195);
  assert.equal(parsed.musicians[0].role, 'Κλαρίνο');
  assert.equal(parsed.musicians[0].tracks, '1,3,5,6α,7');
  assert.equal(parsed.musicians[1].role, 'Βιολί');
  assert.equal(parsed.musicians[1].tracks, null);
});

test('areAlbumsIdentical, findDuplicateAlbum, and deduplicateAlbumBatch prevent identical releases', () => {
  const dbAlbums = [
    {
      id: 1,
      catalog_number: 'GM 4314',
      barcode: '5205299033028',
      album_title: 'ΖΩΝΤΑΝΑ ΣΤΑ ΑΡΑΧΩΒΙΤΙΚΑ',
      album_artist: 'ΔΙΑΦΟΡΟΙ',
    },
  ];

  // Identical barcode with whitespace/case differences matches DB
  assert.equal(
    areAlbumsIdentical(dbAlbums[0], {
      catalog_number: 'gm-4314',
      barcode: ' 5205299033028 ',
      album_title: 'ζωντανα στα αραχωβιτικα',
    }),
    true
  );

  // Distinct release does NOT match
  assert.equal(
    areAlbumsIdentical(dbAlbums[0], {
      catalog_number: 'GM 5001',
      barcode: '5205299099999',
      album_title: 'ΝΕΟΣ ΔΙΣΚΟΣ',
      album_artist: 'ΝΕΟΣ ΚΑΛΛΙΤΕΧΝΗΣ',
    }),
    false
  );

  const batch = [
    {
      catalog_number: 'GM-4314',
      barcode: '5205299033028',
      album_title: 'ΖΩΝΤΑΝΑ ΣΤΑ ΑΡΑΧΩΒΙΤΙΚΑ',
      album_artist: 'ΔΙΑΦΟΡΟΙ',
    },
    {
      catalog_number: 'GM 5001',
      barcode: '5205299050011',
      album_title: 'ΔΙΣΚΟΣ Α',
      album_artist: 'ΚΑΛΛΙΤΕΧΝΗΣ Α',
    },
    {
      catalog_number: 'gm5001',
      barcode: '5205299050011',
      album_title: 'δισκος α',
      album_artist: 'ΚΑΛΛΙΤΕΧΝΗΣ Α',
    },
    {
      catalog_number: 'GM 5002',
      barcode: '5205299050028',
      album_title: 'ΔΙΣΚΟΣ Β',
      album_artist: 'ΚΑΛΛΙΤΕΧΝΗΣ Β',
    },
  ];

  assert.ok(findDuplicateAlbum(batch[0], dbAlbums));
  assert.equal(findDuplicateAlbum(batch[1], dbAlbums), null);

  const result = deduplicateAlbumBatch(batch, dbAlbums);
  assert.equal(result.unique.length, 2);
  assert.equal(result.unique[0].catalog_number, 'GM 5001');
  assert.equal(result.unique[1].catalog_number, 'GM 5002');
  assert.equal(result.skipped.length, 2);
  assert.equal(result.skipped[0].reason, 'database');
  assert.equal(result.skipped[1].reason, 'batch');
});

test('parseSpreadsheetRows handles sparse rows with empty holes and prevents catalog_number spillover', () => {
  // Simulate SheetJS row arrays with empty holes (`new Array(...)` sparse slots)
  const sparseHeader: unknown[] = [];
  sparseHeader[2] = 'A/A';
  sparseHeader[3] = 'ΤΙΤΛΟΣ ΤΡΑΓΟΥΔΙΟΥ';
  sparseHeader[5] = 'min';
  sparseHeader[6] = 'sec';
  sparseHeader[8] = 'ΚΩΔ. ISRC';

  const sparseSong: unknown[] = [];
  sparseSong[2] = '1';
  sparseSong[3] = 'ΤΡΑΓΟΥΔΙ ΣΕ SPARSE ROW';
  sparseSong[5] = '3';
  sparseSong[6] = '25';
  sparseSong[8] = 'GRGM12600952';

  const metaRow: unknown[] = [];
  metaRow[0] = 'ΑΡ. ΚΑΤΑΛΟΓΟΥ : 952';
  metaRow[3] = 'ΠΟΛΥ ΜΕΓΑΛΗ ΣΗΜΕΙΩΣΗ ΠΟΥ ΔΕΝ ΠΡΕΠΕΙ ΝΑ ΜΠΕΙ ΣΤΟΝ ΑΡΙΘΜΟ ΚΑΤΑΛΟΓΟΥ '.repeat(3);

  const titleRow: unknown[] = [];
  titleRow[1] = 'ΓΕΝΙΚΟΣ ΤΙΤΛΟΣ : ΔΙΣΚΟΣ 952';

  const parsed = parseSpreadsheetRows([metaRow, titleRow, sparseHeader, sparseSong]);
  assert.equal(parsed.catalog_number, '952');
  assert.equal(parsed.album_title, 'ΔΙΣΚΟΣ 952');
  assert.equal(parsed.songs.length, 1);
  assert.equal(parsed.songs[0].title_gr, 'ΤΡΑΓΟΥΔΙ ΣΕ SPARSE ROW');
  assert.equal(parsed.songs[0].total_seconds, 205);
});

test('safeHttpUrl validates http/https links and blocks dangerous schemes', () => {
  assert.equal(safeHttpUrl('https://www.generalmusic.gr/shop/'), 'https://www.generalmusic.gr/shop/');
  assert.equal(safeHttpUrl('www.youtube.com/watch?v=abc'), 'https://www.youtube.com/watch?v=abc');
  assert.equal(safeHttpUrl('javascript:alert(1)'), null);
  assert.equal(safeHttpUrl('data:text/html,<script>'), null);
  assert.equal(safeHttpUrl('file:///etc/passwd'), null);
  assert.equal(safeHttpUrl('   '), null);
});

test('parseDelimitedText preserves quoted multi-line timestamped Greek lyrics cleanly', () => {
  const lyricsSample = [
    '0:10',
    '[μουσική]',
    '0:24',
    'δεν θέλω παιδιά να',
    '0:28',
    'δεν θέλω παιδιά να αγαπώ',
    '1:11',
    '[μουσική]',
  ].join('\n');

  const csv = [
    'A/A,CD,ΤΙΤΛΟΣ ΤΡΑΓΟΥΔΙΟΥ,min,sec,ΣΤΙΧΟΥΡΓΟΣ,ΣΤΙΧΟΙ (Lyrics)',
    `1,1,"ΔΕΝ ΘΕΛΩ ΠΑΙΔΙΑ",3,45,"ΣΤΙΧΟΥΡΓΟΣ Α","${lyricsSample}"`,
    '2,2,"ΔΕΥΤΕΡΟΣ ΔΙΣΚΟΣ",4,10,"ΣΤΙΧΟΥΡΓΟΣ Β","0:05\n[μουσική]"',
  ].join('\n');

  const rows = parseDelimitedText(csv);
  assert.equal(rows.length, 3);
  assert.equal(rows[1][5], 'ΣΤΙΧΟΥΡΓΟΣ Α');
  assert.equal(rows[1][6], lyricsSample);

  const parsed = parseSpreadsheetRows(rows);
  assert.equal(parsed.songs.length, 2);
  assert.equal(parsed.songs[0].disc_number, 1);
  assert.equal(parsed.songs[0].songwriter_gr, 'ΣΤΙΧΟΥΡΓΟΣ Α');
  assert.equal(parsed.songs[0].lyrics, lyricsSample);
  assert.equal(parsed.songs[1].disc_number, 2);
});

test('parseWorkbookSheetsToAlbums merges CD 1 + CD 2 tabs while keeping distinct albums separate', () => {
  const sheetCd1 = [
    ['ΑΡ. ΚΑΤΑΛΟΓΟΥ : GM 7777', 'Barcode : 5205299777777', 'ΓΕΝΙΚΟΣ ΤΙΤΛΟΣ : ΔΙΠΛΟΣ ΔΙΣΚΟΣ'],
    ['A/A', 'ΤΙΤΛΟΣ ΤΡΑΓΟΥΔΙΟΥ', 'min', 'sec'],
    ['1', 'ΤΡΑΓΟΥΔΙ CD 1', '3', '10'],
  ];
  const sheetCd2 = [
    ['A/A', 'ΤΙΤΛΟΣ ΤΡΑΓΟΥΔΙΟΥ', 'min', 'sec'],
    ['1', 'ΤΡΑΓΟΥΔΙ CD 2', '4', '20'],
  ];
  const distinctAlbumSheet = [
    ['ΑΡ. ΚΑΤΑΛΟΓΟΥ : GM 8888', 'Barcode : 5205299888888', 'ΓΕΝΙΚΟΣ ΤΙΤΛΟΣ : ΑΛΛΟΣ ΔΙΣΚΟΣ'],
    ['A/A', 'ΤΙΤΛΟΣ ΤΡΑΓΟΥΔΙΟΥ', 'min', 'sec'],
    ['1', 'ΑΛΛΟ ΤΡΑΓΟΥΔΙ', '2', '30'],
  ];

  const albums = parseWorkbookSheetsToAlbums([
    { name: 'CD 1', rows: sheetCd1 },
    { name: 'CD 2', rows: sheetCd2 },
    { name: 'GM 8888', rows: distinctAlbumSheet },
  ]);

  assert.equal(albums.length, 2);
  assert.equal(albums[0].album.catalog_number, 'GM 7777');
  assert.equal(albums[0].album.songs.length, 2);
  assert.equal(albums[0].album.songs[0].disc_number, 1);
  assert.equal(albums[0].album.songs[1].disc_number, 2);
  assert.equal(computeAlbumStats(albums[0].album.songs).discCount, 2);
  assert.equal(albums[1].album.catalog_number, 'GM 8888');
  assert.equal(albums[1].album.songs.length, 1);
});

test('parseSpreadsheetRows supports inline CD 2 divider rows within a single sheet', () => {
  const rows: unknown[][] = [
    ['ΑΡ. ΚΑΤΑΛΟΓΟΥ : GM 6001', 'ΓΕΝΙΚΟΣ ΤΙΤΛΟΣ : SINGLE SHEET MULTI-CD'],
    ['A/A', 'ΤΙΤΛΟΣ ΤΡΑΓΟΥΔΙΟΥ', 'min', 'sec', 'ΣΤΙΧΟΙ'],
    ['1', 'ΠΡΩΤΟ CD ΤΡΑΓΟΥΔΙ', '3', '00', '0:10\n[μουσική]'],
    ['CD 2', '', '', '', ''],
    ['1', 'ΔΕΥΤΕΡΟ CD ΤΡΑΓΟΥΔΙ', '3', '30', '0:15\nΔεύτεροι στίχοι'],
  ];
  const parsed = parseSpreadsheetRows(rows);
  assert.equal(parsed.songs.length, 2);
  assert.equal(parsed.songs[0].disc_number, 1);
  assert.equal(parsed.songs[1].disc_number, 2);
  assert.equal(parsed.songs[1].lyrics, '0:15\nΔεύτεροι στίχοι');
});

test('Apple .numbers codec round-trips 23-column multi-CD album with full timestamped Greek lyrics', () => {
  const sample = createSampleTemplateAlbum();
  const fullPromptLyrics = [
    '0:10',
    '[μουσική]',
    '0:24',
    'δεν θέλω παιδιά να',
    '0:28',
    'δεν θέλω παιδιά να αγαπώ',
    '0:30',
    'δεν θέλω πια να τη',
    '0:34',
    'δω μη με ρωτάτε γιατί μα ρωτήστε',
    '0:44',
    'αυτοί είμαι σαν τυφλός χωρίς αγάπη',
    '0:52',
    'γιατί μου μίνο καημός και το δάκρυ γ',
    '0:57',
    'αυτή γιατί',
    '1:11',
    '[μουσική]',
    '1:22',
    '[μουσική]',
    '1:26',
    'δεν έχει αξία καμιά',
    '1:31',
    'για τη δική μου',
    '1:36',
    'καρδιά όταν μου λέτε γ αυτή με πονάει',
    '1:42',
    'καρδιά όταν μου λέτε γ αυτή με πονάει πιο',
    '1:45',
    'πολύ είμαι σαν τυφλός χωρίς αγάπη γιατί',
    '1:54',
    'α μου μείνω ο καημός και το δάκρυ γ αυτή',
    '2:00',
    'α μου μείνω ο καημός και το δάκρυ γ αυτή γιατί',
    '2:02',
    'γιατί γιατί',
  ].join('\n');
  sample.songs[0].lyrics = fullPromptLyrics;

  const matrix = buildWorkbookMatrix(sample);
  const numbersBuffer = buildNumbersBuffer(matrix, 'GM 0000');
  assert.ok(numbersBuffer.length > 500);

  const internals = inspectNumbersInternals(numbersBuffer);
  assert.equal(internals.sheetName, 'GM 0000');
  assert.equal(internals.cruidsPresent, true);
  assert.equal(internals.cruidsColCount, internals.numCols);
  assert.equal(internals.cruidsRowCount, internals.numRows);
  assert.equal(internals.sstMinId, 1);
  assert.equal(internals.sstNextListId, internals.sstCount + 1);
  assert.equal(internals.tileStorageVersion, 5);
  assert.equal(internals.tileStorageFlag, 1);
  assert.ok(internals.tileRowVersions.every((v) => v === 5));
  assert.equal(internals.hasPropertiesPlist, true);
  assert.equal(internals.hasBuildVersionHistory, true);
  assert.equal(internals.hasDocumentIdentifier, true);
  assert.equal(internals.hasSheetJsMarker, false);
  assert.ok(internals.calcEngineBytes > 100);

  const xlsxMod =
    (XLSX as unknown as { default?: typeof XLSX }).default?.read
      ? (XLSX as unknown as { default: typeof XLSX }).default
      : XLSX;
  const wb = xlsxMod.read(numbersBuffer, { type: 'buffer' });
  assert.ok(wb.SheetNames.length >= 1);
  const rawSheets = wb.SheetNames.map((name) => ({
    name,
    rows: xlsxMod.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '' }),
  }));

  const parsedAlbums = parseWorkbookSheetsToAlbums(rawSheets);
  assert.equal(parsedAlbums.length, 1);
  const parsed = parsedAlbums[0].album;
  assert.equal(parsed.catalog_number, sample.catalog_number);
  assert.equal(parsed.album_title, sample.album_title);
  assert.equal(parsed.songs.length, 2);
  assert.equal(parsed.songs[0].disc_number, 1);
  assert.equal(parsed.songs[1].disc_number, 2);
  assert.equal(parsed.songs[0].lyrics, fullPromptLyrics);
  assert.equal(parsed.musicians[0].tracks, '1,2');
  assert.equal(parsed.cd_digital_playlist_link, sample.cd_digital_playlist_link);
  assert.equal(parsed.physical_product_web_link, sample.physical_product_web_link);
});

test('matchesAlbumSearch matches Greek diacritics/case, song titles, ISRCs, composers, lyrics, and musicians', () => {
  const album = createEmptyAlbum();
  album.catalog_number = 'GM 4400';
  album.barcode = '5205299044002';
  album.album_title = 'ΠΑΡΑΔΟΣΙΑΚΑ ΤΡΑΓΟΥΔΙΑ';
  album.album_artist = 'ΔΙΑΦΟΡΟΙ';
  album.musicians = [{ role: 'Κλαρίνο', name: 'ΜΑΚΗΣ ΚΑΨΑΛΗΣ', tracks: '1,3,5,6α,7', sort_order: 0 }];
  album.songs[0].title_gr = 'ΜΑΝΟΥΛΑ ΜΟΥ ΓΛΥΚΙΑ';
  album.songs[0].title_en = 'Sweet Mother';
  album.songs[0].isrc_code = 'GR-GM1-26-00440';
  album.songs[0].iswc_code = 'T-123.456.789-0';
  album.songs[0].singer_gr = 'ΓΙΩΡΓΟΣ ΚΑΨΑΛΗΣ';
  album.songs[0].composer_gr = 'ΠΑΡΑΔΟΣΙΑΚΟ';
  album.songs[0].lyrics = '0:10\n[μουσική]\n0:22\nΣτο βουνό ψηλά';

  assert.equal(matchesAlbumSearch(album, 'καψαλης'), true);
  assert.equal(matchesAlbumSearch(album, 'Καψάλης'), true);
  assert.equal(matchesAlbumSearch(album, 'μανουλα μου'), true);
  assert.equal(matchesAlbumSearch(album, 'Sweet Mother'), true);
  assert.equal(matchesAlbumSearch(album, 'GRGM12600440'), true);
  assert.equal(matchesAlbumSearch(album, 'GR-GM1-26-00440'), true);
  assert.equal(matchesAlbumSearch(album, 'παραδοσιακο'), true);
  assert.equal(matchesAlbumSearch(album, 'βουνο ψηλα'), true);
  assert.equal(matchesAlbumSearch(album, '6α'), true);
  assert.equal(matchesAlbumSearch(album, 'ΑΝΥΠΑΡΚΤΟΣ ΟΡΟΣ'), false);
});

test('Apple .numbers codec enables wide_offsets cleanly for wide rows exceeding 65530 bytes', () => {
  const hugeCols = 4200; // 4200 * 16 bytes = 67200 bytes > 65530 bytes
  const wideRow = Array.from({ length: hugeCols }, (_, i) => `val-${i}`);
  const buf = buildNumbersBuffer([wideRow], 'Wide Row');
  const internals = inspectNumbersInternals(buf);
  assert.equal(internals.wideOffsetRowCount, 1);

  const xlsxMod =
    (XLSX as unknown as { default?: typeof XLSX }).default?.read
      ? (XLSX as unknown as { default: typeof XLSX }).default
      : XLSX;
  const wb = xlsxMod.read(buf, { type: 'buffer' });
  const rows = xlsxMod.utils.sheet_to_json<string[]>(wb.Sheets['Wide Row'], { header: 1 });
  assert.equal(rows[0][0], 'val-0');
  assert.equal(rows[0][hugeCols - 1], `val-${hugeCols - 1}`);
});

test('Apple .numbers codec splits >256 rows into multiple tiles and frames >64KB IWA streams across Snappy chunks', () => {
  const longGreekLyric = '0:10 [μουσική] Δεν θέλω πια να σε δω γιατί μου έμεινε ο καημός και το δάκρυ '.repeat(5);
  const totalRows = 305;
  const rows: Array<Array<string | number>> = [];
  for (let r = 0; r < totalRows; r++) {
    rows.push([r + 1, `ΤΡΑΓΟΥΔΙ-${r}`, `${longGreekLyric} #${r}`]);
  }
  const buf = buildNumbersBuffer(rows, 'MultiTile');
  const internals = inspectNumbersInternals(buf);
  assert.equal(internals.numRows, totalRows);
  assert.equal(internals.numCols, 3);
  assert.equal(internals.tileCount, 2);
  assert.equal(internals.cruidsRowCount, totalRows);
  assert.equal(internals.hasPropertiesPlist, true);
  assert.equal(internals.hasBuildVersionHistory, true);
  assert.equal(internals.hasDocumentIdentifier, true);
  assert.equal(internals.hasSheetJsMarker, false);

  const xlsxMod =
    (XLSX as unknown as { default?: typeof XLSX }).default?.read
      ? (XLSX as unknown as { default: typeof XLSX }).default
      : XLSX;
  const wb = xlsxMod.read(buf, { type: 'buffer' });
  const parsedRows = xlsxMod.utils.sheet_to_json<Array<string | number>>(wb.Sheets['MultiTile'], { header: 1 });
  assert.equal(parsedRows.length, totalRows);
  assert.equal(parsedRows[0][1], 'ΤΡΑΓΟΥΔΙ-0');
  assert.equal(parsedRows[256][1], 'ΤΡΑΓΟΥΔΙ-256');
  assert.equal(parsedRows[304][1], 'ΤΡΑΓΟΥΔΙ-304');
  assert.ok(String(parsedRows[304][2]).endsWith('#304'));
});

test('CatalogDatabase SQLite supports replace-existing deduplication and migrates legacy DB missing disc_number & lyrics', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'discbase-test-'));
  try {
    // 1. Create a legacy SQLite DB missing disc_number and lyrics columns on songs
    const legacyDbPath = path.join(tmpDir, 'legacy.sqlite');
    const wasmPath = path.resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
    const SQL = await initSqlJs({ locateFile: () => wasmPath, useOldExtensionFunctions: false });
    const legacy = new SQL.Database();
    legacy.run(`
      CREATE TABLE albums (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        barcode TEXT DEFAULT '',
        catalog_number TEXT DEFAULT '',
        label TEXT DEFAULT '',
        phonographic_company TEXT DEFAULT '',
        format TEXT DEFAULT 'CD',
        album_artist TEXT DEFAULT '',
        featured_artists TEXT DEFAULT '',
        album_title TEXT NOT NULL,
        album_time TEXT DEFAULT '00:00',
        total_seconds INTEGER DEFAULT 0,
        release_date TEXT DEFAULT '',
        return_date TEXT DEFAULT '',
        album_music_category TEXT DEFAULT '',
        producer TEXT DEFAULT '',
        production_company TEXT DEFAULT '',
        print_design TEXT DEFAULT '',
        cd_digital_playlist_link TEXT DEFAULT '',
        physical_product_web_link TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE songs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        album_id INTEGER NOT NULL,
        track_no TEXT DEFAULT '',
        title_gr TEXT DEFAULT '',
        title_en TEXT DEFAULT '',
        duration_min INTEGER DEFAULT NULL,
        duration_sec INTEGER DEFAULT NULL,
        total_seconds INTEGER DEFAULT 0,
        full_track INTEGER DEFAULT 1,
        pot_pouri INTEGER DEFAULT 0,
        isrc_code TEXT DEFAULT '',
        iswc_code TEXT DEFAULT '',
        autodia_code TEXT DEFAULT '',
        composer_gr TEXT DEFAULT '',
        composer_en TEXT DEFAULT '',
        songwriter_gr TEXT DEFAULT '',
        songwriter_en TEXT DEFAULT '',
        digital_web_link TEXT DEFAULT '',
        singer_gr TEXT DEFAULT '',
        singer_en TEXT DEFAULT '',
        aepi_percent REAL DEFAULT NULL,
        final_aepi_percent REAL DEFAULT NULL,
        notes TEXT DEFAULT '',
        sort_order INTEGER DEFAULT 0
      );
      CREATE TABLE musicians (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        album_id INTEGER NOT NULL,
        role TEXT DEFAULT '',
        name TEXT DEFAULT '',
        sort_order INTEGER DEFAULT 0
      );
    `);
    legacy.run(
      `INSERT INTO albums (barcode, catalog_number, album_title) VALUES ('5205299111111', 'GM 1111', 'OLD VERSION ALBUM');`
    );
    legacy.run(
      `INSERT INTO songs (album_id, track_no, title_gr, duration_min, duration_sec, total_seconds, sort_order) VALUES (1, '1', 'OLD TRACK', 3, 0, 180, 0);`
    );
    fs.writeFileSync(legacyDbPath, Buffer.from(legacy.export()));
    legacy.close();

    // 2. Open with CatalogDatabase configured to legacyDbPath -> verify auto-migration works
    process.env.SQLITE_DB_PATH = legacyDbPath;
    const db = new CatalogDatabase(tmpDir);
    await db.initialize();

    const initialList = await db.listAlbums();
    assert.equal(initialList.length, 1);
    assert.equal(initialList[0].album_title, 'OLD VERSION ALBUM');

    // 3. Import updated album with same catalog/barcode using replaceExisting: true -> must replace in-place (count stays 1!)
    const updatedAlbum = createSampleTemplateAlbum();
    updatedAlbum.catalog_number = 'GM 1111';
    updatedAlbum.barcode = '5205299111111';
    updatedAlbum.album_title = 'UPDATED MULTI-CD ALBUM';

    const skipRes = await db.importAlbumsDeduplicated([updatedAlbum], { replaceExisting: false });
    assert.equal(skipRes.imported.length, 0);
    assert.equal(skipRes.replaced.length, 0);
    assert.equal(skipRes.skipped.length, 1);

    const replaceRes = await db.importAlbumsDeduplicated([updatedAlbum], { replaceExisting: true });
    assert.equal(replaceRes.imported.length, 0);
    assert.equal(replaceRes.replaced.length, 1);
    assert.equal(replaceRes.skipped.length, 0);
    assert.equal(replaceRes.failed.length, 0);

    const afterList = await db.listAlbums();
    assert.equal(afterList.length, 1);
    assert.equal(afterList[0].album_title, 'UPDATED MULTI-CD ALBUM');
    assert.equal(afterList[0].disc_count, 2);

    const fetched = await db.getAlbum(afterList[0].id);
    assert.ok(fetched);
    assert.equal(fetched.songs.length, 2);
    assert.equal(fetched.songs[0].disc_number, 1);
    assert.equal(fetched.songs[1].disc_number, 2);
    assert.ok(fetched.songs[0].lyrics.includes('0:10\n[μουσική]'));
  } finally {
    delete process.env.SQLITE_DB_PATH;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('parseDbTimestamp, formatCatalogDateTime, and getAlbumActivityInfo handle SQLite UTC and ISO timestamps', () => {
  const sqliteDt = parseDbTimestamp('2026-11-26 12:30:00');
  assert.ok(sqliteDt);
  assert.equal(sqliteDt.toISOString(), '2026-11-26T12:30:00.000Z');
  assert.equal(parseDbTimestamp(''), null);
  assert.equal(parseDbTimestamp('not-a-date'), null);
  assert.equal(formatCatalogDateTime(''), '—');

  const importedOnly = getAlbumActivityInfo('2026-11-26T12:30:00.000Z', '2026-11-26T12:30:01.000Z', 'en-US');
  assert.ok(importedOnly);
  assert.equal(importedOnly.kind, 'Imported');
  assert.ok(importedOnly.tooltip.includes('Imported:'));
  assert.ok(importedOnly.tooltip.includes('Last modified:'));

  const updatedLater = getAlbumActivityInfo('2026-11-26T12:30:00.000Z', '2026-11-26T14:45:00.000Z', 'en-US');
  assert.ok(updatedLater);
  assert.equal(updatedLater.kind, 'Updated');
  assert.notEqual(updatedLater.importedFormatted, updatedLater.updatedFormatted);
});

test('toElot743Greeklish follows official ELOT 743 / passport.gov.gr rules', () => {
  assert.equal(toElot743Greeklish('Γιώργος Καψάλης'), 'Giorgos Kapsalis');
  assert.equal(toElot743Greeklish('ΑΥΓΟΥΣΤΟΣ'), 'AVGOUSTOS');
  assert.equal(toElot743Greeklish('αυγό'), 'avgo');
  assert.equal(toElot743Greeklish('αυτός'), 'aftos');
  assert.equal(toElot743Greeklish('Ευαγγελία'), 'Evangelia');
  assert.equal(toElot743Greeklish('Ελευθερία'), 'Eleftheria');
  assert.equal(toElot743Greeklish('ηυξημένος'), 'ifximenos');
  assert.equal(toElot743Greeklish('άυλος'), 'aylos');
  assert.equal(toElot743Greeklish('αϋπνία'), 'aypnia');
  assert.equal(toElot743Greeklish('μπάλα'), 'bala');
  assert.equal(toElot743Greeklish('Μπάμπης'), 'Bampis');
  assert.equal(toElot743Greeklish('ΜΠΑΜΠΗΣ'), 'BAMPIS');
  assert.equal(toElot743Greeklish('καμπ'), 'kab');
  assert.equal(toElot743Greeklish('Καμπάνα'), 'Kampana');
  assert.equal(toElot743Greeklish('Ντίνος Γκίκας'), 'Ntinos Gkikas');
  assert.equal(toElot743Greeklish('Άγγελος Αγχίαλος Σφίγξ'), 'Angelos Anchialos Sfinx');
  assert.equal(toElot743Greeklish('Θεσσαλονίκη Χριστίνα Ψαράς Τζένη'), 'Thessaloniki Christina Psaras Tzeni');
  assert.equal(toElot743Greeklish('Αθήνα'.normalize('NFD')), 'Athina');
  assert.equal(toElot743Greeklish('Ο ΛΙΟΥΛΙΟΣ'), 'O LIOULIOS');
});

test('normalizeExecutionType and execution_type round-trip through XLSX/Numbers exports', () => {
  assert.deepEqual(SONG_EXECUTION_OPTIONS, ["Α' εκτέλεση", "Β' εκτέλεση", 'Remaster']);
  assert.equal(normalizeExecutionType("A' εκτελεση"), "Α' εκτέλεση");
  assert.equal(normalizeExecutionType("Β' εκτέλεση"), "Β' εκτέλεση");
  assert.equal(normalizeExecutionType('remaster'), 'Remaster');
  assert.equal(normalizeExecutionType(''), '');

  const album = createSampleTemplateAlbum();
  album.songs[0].execution_type = "Α' εκτέλεση";
  album.songs[1].execution_type = 'Remaster';

  const matrix = buildWorkbookMatrix(album);
  const flatCells = matrix.flat().map((c) => String(c ?? ''));
  assert.equal(
    flatCells.some((cell) => /ΗΜ\.?\s*ΕΠΙΣΤΡΟΦΗΣ/i.test(cell)),
    false,
    'Exported matrix must not contain ΗΜ.ΕΠΙΣΤΡΟΦΗΣ'
  );

  const numbersBuf = buildNumbersBuffer(matrix, 'ExecutionTest');
  const xlsxMod =
    (XLSX as unknown as { default?: typeof XLSX }).default?.read
      ? (XLSX as unknown as { default: typeof XLSX }).default
      : XLSX;
  const wb = xlsxMod.read(numbersBuf, { type: 'buffer' });
  const rawSheets = wb.SheetNames.map((name) => ({
    name,
    rows: xlsxMod.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '' }),
  }));
  const parsed = parseWorkbookSheetsToAlbums(rawSheets)[0].album;
  assert.equal(parsed.songs[0].execution_type, "Α' εκτέλεση");
  assert.equal(parsed.songs[1].execution_type, 'Remaster');
});

test('buildWorkbookMatrix omits hiddenCols and aligns summary footer cells in XLSX and Numbers exports', () => {
  const album = createSampleTemplateAlbum();
  album.songs[0].execution_type = "Β' εκτέλεση";
  album.songs[0].aepi_percent = 12.5;
  album.songs[0].final_aepi_percent = 12.5;
  album.songs[0].notes = 'Internal note should stay hidden';

  const hiddenCols = ['execution_type', 'aepi_percent', 'final_aepi_percent', 'notes'];
  const matrix = buildWorkbookMatrix(album, { hiddenCols });
  const headerRow = matrix.find((r) => r.includes('ΤΙΤΛΟΣ ΤΡΑΓΟΥΔΙΟΥ')) || [];

  assert.equal(headerRow.includes('ΕΚΤΕΛΕΣΗ'), false);
  assert.equal(headerRow.includes('ΠΟΣΟΣΤΟ ΑΕΠΙ %'), false);
  assert.equal(headerRow.includes('ΤΕΛΙΚΟ ΠΟΣΟΣΤΟ ΑΕΠΙ'), false);
  assert.equal(headerRow.includes('ΠΑΡΑΤΗΡΗΣΕΙΣ'), false);
  assert.equal(headerRow.includes('ΤΙΤΛΟΣ ΤΡΑΓΟΥΔΙΟΥ'), true);
  assert.equal(headerRow.includes('ΣΤΙΧΟΙ (Lyrics)'), true);

  const flatText = matrix.flat().map((c) => String(c ?? ''));
  assert.equal(flatText.includes("Β' εκτέλεση"), false);
  assert.equal(flatText.includes('Internal note should stay hidden'), false);
  assert.equal(flatText.includes('ΤΕΛΙΚΟ ΠΟΣΟΣΤΟ ΑΕΠΙ ΑΝΑ CD'), false);

  const totalSecColIdx = headerRow.indexOf('ΤΕΛΙΚΗ ΔΙΑΡΚΕΙΑ (sec)');
  const totalSecRow = matrix.find((r) => r[0] === 'ΣΥΝΟΛΙΚΗ ΔΙΑΡΚΕΙΑ ΤΡΑΓΟΥΔΙΩΝ') || [];
  assert.equal(totalSecRow[totalSecColIdx], album.total_seconds);

  const fullColIdx = headerRow.indexOf('ΟΛΟΚΛΗΡΟ');
  const potColIdx = headerRow.indexOf('ΠΟΤ - ΠΟΥΡΙ');
  const countRow = matrix.find((r) => r[0] === 'ΣΥΝΟΛΟ ΟΛΟΚΛΗΡΩΝ & ΠΟΤ-ΠΟΥΡΙ') || [];
  assert.equal(countRow[fullColIdx], 2);
  assert.equal(countRow[potColIdx], 0);

  const numbersBuf = buildNumbersBuffer(matrix, 'HiddenTest');
  const xlsxMod =
    (XLSX as unknown as { default?: typeof XLSX }).default?.read
      ? (XLSX as unknown as { default: typeof XLSX }).default
      : XLSX;
  const wb = xlsxMod.read(numbersBuf, { type: 'buffer' });
  const exportedRows = xlsxMod.utils.sheet_to_json<unknown[]>(wb.Sheets['HiddenTest'], { header: 1 });
  const exportedFlat = exportedRows.flat().map((c) => String(c ?? ''));
  assert.equal(exportedFlat.includes('ΠΟΣΟΣΤΟ ΑΕΠΙ %'), false);
  assert.equal(exportedFlat.includes('Internal note should stay hidden'), false);
});

test('parseSpreadsheetRows auto-populates empty English track fields using ELOT 743', () => {
  const rows = [
    ['ΑΡ. ΚΑΤΑΛΟΓΟΥ : GM 743', 'ΓΕΝΙΚΟΣ ΤΙΤΛΟΣ : ΕΛΟΤ ΔΟΚΙΜΗ'],
    ['A/A', 'ΤΙΤΛΟΣ ΤΡΑΓΟΥΔΙΟΥ', 'ΣΥΝΘΕΤΗΣ', 'ΣΤΙΧΟΥΡΓΟΣ', 'ΤΡΑΓΟΥΔΙΣΤΗΣ', 'min', 'sec'],
    ['1', 'Μπάμπης και Ευαγγελία', 'Γιώργος', 'Ντίνος', 'Θεσσαλονίκη', '3', '10'],
  ];
  const parsed = parseSpreadsheetRows(rows);
  assert.equal(parsed.songs[0].title_en, 'Bampis kai Evangelia');
  assert.equal(parsed.songs[0].composer_en, 'Giorgos');
  assert.equal(parsed.songs[0].songwriter_en, 'Ntinos');
  assert.equal(parsed.songs[0].singer_en, 'Thessaloniki');
});

test('electron/afterPack.cjs collectSigningTargets orders nested targets inside-out', async () => {
  const { collectSigningTargets, buildCodesignArgs } = await import('../../electron/afterPack.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'discbase-mac-sign-'));
  try {
    const appDir = path.join(tmpDir, 'DiscBase Studio.app');
    const contentsDir = path.join(appDir, 'Contents');
    const macOsDir = path.join(contentsDir, 'MacOS');
    const fwBinDir = path.join(
      contentsDir,
      'Frameworks',
      'Electron Framework.framework',
      'Versions',
      'A',
      'Libraries'
    );
    const helperDir = path.join(
      contentsDir,
      'Frameworks',
      'DiscBase Studio Helper.app',
      'Contents',
      'MacOS'
    );
    const nativeAddonDir = path.join(contentsDir, 'Resources', 'app.asar.unpacked', 'node_modules', 'addon');
    fs.mkdirSync(macOsDir, { recursive: true });
    fs.mkdirSync(fwBinDir, { recursive: true });
    fs.mkdirSync(helperDir, { recursive: true });
    fs.mkdirSync(nativeAddonDir, { recursive: true });

    const machOHeader = Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0, 0]);
    fs.writeFileSync(path.join(macOsDir, 'DiscBase Studio'), machOHeader);
    fs.writeFileSync(path.join(fwBinDir, 'libffmpeg.dylib'), machOHeader);
    fs.writeFileSync(path.join(nativeAddonDir, 'binding.node'), machOHeader);
    fs.writeFileSync(path.join(helperDir, 'DiscBase Studio Helper'), machOHeader);

    const targets = collectSigningTargets(appDir);
    assert.ok(targets.innerBinaries.some((p: string) => p.endsWith('libffmpeg.dylib')));
    assert.ok(targets.innerBinaries.some((p: string) => p.endsWith('binding.node')));
    assert.ok(targets.innerBinaries.some((p: string) => p.endsWith('DiscBase Studio Helper')));
    assert.equal(
      targets.innerBinaries.some((p: string) => p === path.join(macOsDir, 'DiscBase Studio')),
      false
    );
    assert.ok(targets.frameworks.some((p: string) => p.endsWith('Electron Framework.framework')));
    assert.ok(targets.nestedApps.some((p: string) => p.endsWith('DiscBase Studio Helper.app')));

    const entPath = path.join(tmpDir, 'entitlements.plist');
    fs.writeFileSync(entPath, '<plist></plist>');
    const appSignArgs = buildCodesignArgs(appDir, entPath);
    assert.ok(appSignArgs.includes('--options'));
    assert.equal(appSignArgs[appSignArgs.indexOf('--options') + 1], 'runtime');
    assert.ok(appSignArgs.includes('--entitlements'));
    assert.equal(appSignArgs[appSignArgs.indexOf('--entitlements') + 1], entPath);

    const binSignArgs = buildCodesignArgs(path.join(fwBinDir, 'libffmpeg.dylib'), null);
    assert.ok(binSignArgs.includes('--options'));
    assert.equal(binSignArgs.includes('--entitlements'), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('electron/desktopIntegration.cjs resolves icons and registers Fedora/GNOME AppImage desktop entry & icons', async () => {
  const {
    APP_ID,
    LINUX_DESKTOP_ID,
    buildLinuxDesktopEntry,
    ensureLinuxAppImageIntegration,
    resolveWindowIconPath,
  } = await import('../../electron/desktopIntegration.cjs');

  assert.equal(APP_ID, 'com.discbase.studio');
  assert.equal(LINUX_DESKTOP_ID, 'discbase-studio.desktop');

  const winIcon = resolveWindowIconPath('win32', process.cwd());
  const linuxIcon = resolveWindowIconPath('linux', process.cwd());
  assert.ok(winIcon && winIcon.endsWith('icon.ico'));
  assert.ok(linuxIcon && linuxIcon.endsWith('256x256.png'));

  const desktopText = buildLinuxDesktopEntry({ execPath: '/home/user/Apps/DiscBase Studio.AppImage' });
  assert.ok(desktopText.includes('Exec="/home/user/Apps/DiscBase Studio.AppImage" %U'));
  assert.ok(desktopText.includes('Icon=discbase-studio'));
  assert.ok(desktopText.includes('StartupWMClass=discbase-studio'));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'discbase-linux-xdg-'));
  try {
    const fakeAppImage = path.join(tmpDir, 'DiscBase-Studio-3.0.0.AppImage');
    const xdgDataHome = path.join(tmpDir, 'share');
    fs.writeFileSync(fakeAppImage, '#!/bin/sh\n');

    const res = ensureLinuxAppImageIntegration({
      appImagePath: fakeAppImage,
      appRoot: process.cwd(),
      xdgDataHome,
      skipCacheRefresh: true,
    });

    assert.equal(res.installed, true);
    assert.equal(res.copiedIcons, 8);
    assert.equal(res.updatedDesktopFile, true);
    assert.ok(fs.existsSync(path.join(xdgDataHome, 'applications', 'discbase-studio.desktop')));
    assert.ok(fs.existsSync(path.join(xdgDataHome, 'icons', 'hicolor', '256x256', 'apps', 'discbase-studio.png')));
    assert.ok(fs.existsSync(path.join(xdgDataHome, 'icons', 'discbase-studio.png')));

    // Second run with same AppImage path should be idempotent (updatedDesktopFile: false)
    const res2 = ensureLinuxAppImageIntegration({
      appImagePath: fakeAppImage,
      appRoot: process.cwd(),
      xdgDataHome,
      skipCacheRefresh: true,
    });
    assert.equal(res2.updatedDesktopFile, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Electron packaging keeps build tools out of runtime dependencies and excludes node_modules for universal macOS', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
  const runtimeDeps = pkg.dependencies || {};
  for (const buildTool of ['vite', '@vitejs/plugin-react', '@tailwindcss/vite', '@types/sql.js']) {
    assert.equal(runtimeDeps[buildTool], undefined, `${buildTool} must not be in runtime dependencies`);
    assert.ok(pkg.devDependencies?.[buildTool], `${buildTool} should be in devDependencies`);
  }

  const builderYml = fs.readFileSync(path.join(process.cwd(), 'electron-builder.yml'), 'utf8');
  assert.ok(builderYml.includes('npmRebuild: false'));
  assert.ok(builderYml.includes('!**/node_modules/**/*'));

  const workflowsDir = path.join(process.cwd(), '.github', 'workflows');
  if (fs.existsSync(workflowsDir)) {
    const workflowFiles = fs
      .readdirSync(workflowsDir)
      .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
      .map((name) => ({
        name,
        content: fs.readFileSync(path.join(workflowsDir, name), 'utf8'),
      }))
      .filter((wf) => wf.content.includes('electron-builder'));

    for (const wf of workflowFiles.filter((w) => w.content.includes('asarUnpack'))) {
      assert.ok(
        wf.content.includes('npmRebuild: false'),
        `${wf.name} should set npmRebuild: false`
      );
      assert.ok(
        wf.content.includes('!**/node_modules/**/*'),
        `${wf.name} should exclude node_modules for universal macOS`
      );
    }
  }
});

test('v3.0 single-album workbook export/import round-trips album notes, song notes, lyrics, and empty song links losslessly', () => {
  const album = createEmptyAlbum();
  album.catalog_number = 'GM 5001';
  album.barcode = '5205299500011';
  album.album_title = 'ΔΟΚΙΜΗ ΕΞΑΓΩΓΗΣ';
  album.album_artist = 'ΚΑΛΛΙΤΕΧΝΗΣ Α';
  album.featured_artists = 'Συμμετέχει: ΦΙΛΙΚΗ ΣΥΜΜΕΤΟΧΗ';
  album.label = 'GENERAL MUSIC';
  album.phonographic_company = 'GM PHONO';
  album.production_company = 'GM PROD';
  album.print_design = 'Studio Design (Athens: 2026)';
  album.producer = 'Π. ΠΑΠΑΔΟΠΟΥΛΟΣ';
  album.release_date = '2026-11-20';
  album.cd_digital_playlist_link = 'https://example.com/playlist/5001';
  album.notes = 'Γραμμή 1: (Master copy 2026)\nΓραμμή 2: Special notes, keep verbatim!';
  album.songs = [
    {
      ...createEmptySong(1),
      disc_number: 1,
      title_gr: 'ΠΡΩΤΟ ΤΡΑΓΟΥΔΙ',
      title_en: 'First Track',
      execution_type: 'Live',
      duration_min: 3,
      duration_sec: 45,
      singer_gr: 'ΤΡΑΓΟΥΔΙΣΤΗΣ',
      composer_gr: 'ΣΥΝΘΕΤΗΣ',
      songwriter_gr: 'ΣΤΙΧΟΥΡΓΟΣ',
      aepi_percent: 12.5,
      final_aepi_percent: 25,
      isrc_code: 'GRGM12650001',
      digital_web_link: '',
      notes: 'Σημείωση τραγουδιού 1 (Live)',
      lyrics: 'Στίχος Α\nΣτίχος Β\nΣτίχος Γ',
    },
    {
      ...createEmptySong(2),
      disc_number: 2,
      title_gr: 'ΔΕΥΤΕΡΟ ΤΡΑΓΟΥΔΙ',
      duration_min: 2,
      duration_sec: 10,
      digital_web_link: 'https://example.com/track/2',
      notes: 'Δεύτερη σημείωση',
    },
  ];
  album.musicians = [];

  const matrix = buildWorkbookMatrix(album);
  const flatText = matrix.flat().map(String).join('\n');
  assert.ok(!flatText.includes('ΗΜ.ΕΠΙΣΤΡΟΦΗΣ'), 'Must never emit Return Date');
  assert.ok(flatText.includes('CD Digital Playlist link: https://example.com/playlist/5001'));
  assert.ok(flatText.includes('Σημειώσεις Άλμπουμ:'));

  const reparsed = parseSpreadsheetRows(matrix);
  assert.equal(reparsed.catalog_number, 'GM 5001');
  assert.equal(reparsed.notes, 'Γραμμή 1: (Master copy 2026)\nΓραμμή 2: Special notes, keep verbatim!');
  assert.equal(reparsed.print_design, 'Studio Design (Athens: 2026)');
  assert.equal(reparsed.production_company, 'GM PROD');
  assert.equal(reparsed.cd_digital_playlist_link, 'https://example.com/playlist/5001');
  assert.equal(reparsed.songs.length, 2);
  assert.equal(reparsed.songs[0].digital_web_link, '', 'Empty song link must not inherit album playlist link');
  assert.equal(reparsed.songs[0].notes, 'Σημείωση τραγουδιού 1 (Live)');
  assert.equal(reparsed.songs[0].lyrics, 'Στίχος Α\nΣτίχος Β\nΣτίχος Γ');
  assert.equal(reparsed.songs[0].execution_type, 'Live');
  assert.equal(reparsed.songs[0].disc_number, 1);
  assert.equal(reparsed.songs[1].disc_number, 2);
  assert.equal(reparsed.songs[1].digital_web_link, 'https://example.com/track/2');
  assert.equal(reparsed.songs[1].notes, 'Δεύτερη σημείωση');
});

test('v3.0 multi-sheet Catalog Results XLSX export/import round-trips all fields losslessly', () => {
  const album1 = createEmptyAlbum();
  album1.catalog_number = 'GM 6001';
  album1.barcode = '5205299600010';
  album1.album_title = 'ΠΛΗΡΕΣ ΑΛΜΠΟΥΜ 1';
  album1.album_artist = 'ΚΑΛΛΙΤΕΧΝΗΣ 1';
  album1.featured_artists = 'Guest A';
  album1.label = 'GENERAL MUSIC';
  album1.phonographic_company = 'PHONO ONE';
  album1.production_company = 'PROD ONE';
  album1.print_design = 'Cover Lab';
  album1.producer = 'PRODUCER ONE';
  album1.release_date = '2026-03-14';
  album1.cd_digital_playlist_link = 'https://example.com/cd/6001';
  album1.notes = 'Album 1 notes:\nLine 2 with (parens) & Greek: ΑΒΓ';
  album1.created_at = '2026-03-14T10:20:30.000Z';
  album1.updated_at = '2026-12-20T15:45:00.000Z';
  album1.musicians = [
    { role: 'Κλαρίνο', name: 'ΝΙΚΟΣ', tracks: '1,2', sort_order: 0 },
    { role: 'Βιολί', name: 'ΕΛΕΝΗ', tracks: null, sort_order: 1 },
  ];
  album1.songs = [
    {
      ...createEmptySong(1),
      disc_number: 1,
      title_gr: 'ΤΡΑΓΟΥΔΙ ΕΝΑ',
      title_en: 'Song One',
      execution_type: 'Remaster',
      duration_min: 4,
      duration_sec: 12,
      singer_gr: 'ΤΡΑΓΟΥΔΙΣΤΗΣ 1',
      singer_en: 'Singer 1',
      composer_gr: 'ΣΥΝΘΕΤΗΣ 1',
      composer_en: 'Composer 1',
      songwriter_gr: 'ΣΤΙΧΟΥΡΓΟΣ 1',
      songwriter_en: 'Writer 1',
      aepi_percent: 33.3,
      final_aepi_percent: 66.6,
      isrc_code: 'GRGM12660001',
      iswc_code: 'T-123456789-0',
      autodia_code: 'AD-42',
      digital_web_link: '',
      notes: 'Keep this song note!',
      lyrics: 'First line\nSecond line',
    },
  ];

  const album2 = createEmptyAlbum();
  album2.catalog_number = 'GM 6002';
  album2.album_title = 'ΠΛΗΡΕΣ ΑΛΜΠΟΥΜ 2';
  album2.notes = 'Second album offline note';
  album2.songs = [
    {
      ...createEmptySong(1),
      title_gr: 'ΤΡΑΓΟΥΔΙ ΔΥΟ',
      duration_min: 2,
      duration_sec: 5,
      notes: 'Note on track 2',
    },
  ];
  album2.musicians = [];

  const sheets = buildCatalogExportSheets([album1, album2]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheets.catalogRows), 'Catalog Results');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheets.songRows), 'Songs');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheets.musicianRows), 'Musicians');

  const bytes = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const parsedWb = XLSX.read(bytes, { type: 'buffer' });
  const importedSheets = parsedWb.SheetNames.map((name) => ({
    name,
    rows: XLSX.utils.sheet_to_json<unknown[]>(parsedWb.Sheets[name], {
      header: 1,
      raw: false,
      defval: '',
    }),
  }));

  const restored = parseWorkbookSheetsToAlbums(importedSheets);
  assert.equal(restored.length, 2);

  const r1 = restored[0].album;
  assert.equal(r1.catalog_number, 'GM 6001');
  assert.equal(r1.barcode, '5205299600010');
  assert.equal(r1.album_title, 'ΠΛΗΡΕΣ ΑΛΜΠΟΥΜ 1');
  assert.equal(r1.phonographic_company, 'PHONO ONE');
  assert.equal(r1.production_company, 'PROD ONE');
  assert.equal(r1.print_design, 'Cover Lab');
  assert.equal(r1.producer, 'PRODUCER ONE');
  assert.equal(r1.notes, 'Album 1 notes:\nLine 2 with (parens) & Greek: ΑΒΓ');
  assert.equal(r1.cd_digital_playlist_link, 'https://example.com/cd/6001');
  assert.equal(r1.created_at, '2026-03-14T10:20:30.000Z');
  assert.equal(r1.updated_at, '2026-12-20T15:45:00.000Z');
  assert.equal(r1.songs.length, 1);
  assert.equal(r1.songs[0].execution_type, 'Remaster');
  assert.equal(r1.songs[0].aepi_percent, 33.3);
  assert.equal(r1.songs[0].final_aepi_percent, 66.6);
  assert.equal(r1.songs[0].digital_web_link, '');
  assert.equal(r1.songs[0].notes, 'Keep this song note!');
  assert.equal(r1.songs[0].lyrics, 'First line\nSecond line');
  assert.equal(r1.musicians.length, 2);
  assert.equal(r1.musicians[0].tracks, '1,2');
  assert.equal(r1.musicians[1].tracks, null);

  const r2 = restored[1].album;
  assert.equal(r2.catalog_number, 'GM 6002');
  assert.equal(r2.notes, 'Second album offline note');
  assert.equal(r2.songs[0].notes, 'Note on track 2');
});

