import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CatalogDatabase } from './db';
import { createEmptyAlbum } from '../src/utils/catalogMath';

test('CatalogDatabase initializes SQLite 3 file, supports CRUD & search, and persists across restarts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'discbase-sqlite-test-'));
  try {
    const db1 = new CatalogDatabase(tmpDir);
    await db1.initialize();

    const status = await db1.getDbStatus();
    assert.equal(status.mode, 'sqlite');
    assert.equal(status.connected, true);
    assert.ok(status.sqlitePath && fs.existsSync(status.sqlitePath));
    assert.equal(status.albumCount, 2);

    // Verify valid SQLite 3 binary header on disk
    const header = fs.readFileSync(status.sqlitePath).subarray(0, 16).toString('utf-8');
    assert.equal(header, 'SQLite format 3\u0000');

    // Create a new album with Greek & English metadata + song ISRC + musician tracks
    const draft = createEmptyAlbum();
    draft.catalog_number = 'GM 9999';
    draft.barcode = '5205299999999';
    draft.album_title = 'ΔΟΚΙΜΑΣΤΙΚΟΣ ΔΙΣΚΟΣ SQLITE';
    draft.album_artist = 'ΔΟΚΙΜΗ';
    draft.songs[0].title_gr = 'ΠΡΩΤΟ ΤΡΑΓΟΥΔΙ ΚΑΨΑΛΗΣ';
    draft.songs[0].title_en = 'First Song';
    draft.songs[0].execution_type = "Α' εκτέλεση";
    draft.songs[0].singer_gr = 'ΚΑΨΑΛΗΣ';
    draft.songs[0].duration_min = 4;
    draft.songs[0].duration_sec = 15;
    draft.songs[0].isrc_code = 'GRGM12699901';
    draft.musicians = [
      { role: 'Κλαρίνο', name: 'ΓΙΩΡΓΟΣ', tracks: '1,3,5,6α,7', sort_order: 0 },
      { role: 'Βιολί', name: 'ΜΑΡΙΑ', tracks: '', sort_order: 1 },
    ];

    const created = await db1.createAlbum(draft);
    assert.ok(created.id && created.id > 0);
    assert.ok(created.created_at && created.created_at.endsWith('Z'));
    assert.ok(created.updated_at && created.updated_at.endsWith('Z'));
    assert.equal(created.total_seconds, 255);
    assert.equal(created.album_time, '04:15');
    assert.equal(created.musicians.length, 2);
    assert.equal(created.musicians[0].tracks, '1,3,5,6α,7');
    assert.equal(created.musicians[1].tracks, null);

    // Search by song ISRC, song title (Greek case/diacritics), and musician name
    const isrcHits = await db1.listAlbums('GRGM12699901');
    assert.equal(isrcHits.length, 1);
    assert.equal(isrcHits[0].catalog_number, 'GM 9999');
    assert.ok(isrcHits[0].created_at && isrcHits[0].created_at.endsWith('Z'));
    assert.ok(isrcHits[0].updated_at && isrcHits[0].updated_at.endsWith('Z'));

    const greekHits = await db1.listAlbums('καψαλης');
    assert.equal(greekHits.length, 1);
    assert.equal(greekHits[0].catalog_number, 'GM 9999');

    const titleHits = await db1.listAlbums('πρωτο τραγουδι');
    assert.equal(titleHits.length, 1);
    assert.equal(titleHits[0].catalog_number, 'GM 9999');

    // Update album after a brief pause and verify updated_at advances while created_at stays fixed
    await new Promise((resolve) => setTimeout(resolve, 15));
    created.album_title = 'ΕΝΗΜΕΡΩΜΕΝΟΣ ΔΙΣΚΟΣ';
    created.songs[0].execution_type = 'Remaster';
    created.musicians[0].tracks = '1,2';
    const updated = await db1.updateAlbum(created.id!, created);
    assert.equal(updated?.album_title, 'ΕΝΗΜΕΡΩΜΕΝΟΣ ΔΙΣΚΟΣ');
    assert.equal(updated?.songs[0].execution_type, 'Remaster');
    assert.equal(updated?.musicians[0].tracks, '1,2');
    assert.equal(updated?.created_at, created.created_at);
    assert.ok(updated?.updated_at && updated.updated_at > created.updated_at!);

    // Search by execution_type
    const remasterHits = await db1.listAlbums('Remaster');
    assert.equal(remasterHits.length, 1);
    assert.equal(remasterHits[0].catalog_number, 'GM 9999');

    // Re-open database from disk to verify persistence
    const db2 = new CatalogDatabase(tmpDir);
    await db2.initialize();
    const loaded = await db2.getAlbum(created.id!);
    assert.equal(loaded?.album_title, 'ΕΝΗΜΕΡΩΜΕΝΟΣ ΔΙΣΚΟΣ');
    assert.equal(loaded?.songs[0].execution_type, 'Remaster');
    assert.equal(loaded?.created_at, created.created_at);
    assert.equal(loaded?.updated_at, updated?.updated_at);
    assert.equal(loaded?.songs[0].isrc_code, 'GRGM12699901');
    assert.equal(loaded?.musicians[0].tracks, '1,2');
    assert.equal(loaded?.musicians[1].tracks, null);

    // Export downloadable .sqlite bytes
    const dl = db2.getSqliteFileForDownload();
    assert.equal(dl.bytes.subarray(0, 16).toString('utf-8'), 'SQLite format 3\u0000');

    // Switch to a second custom SQLite file path
    const customSqlite = path.join(tmpDir, 'custom-library.db');
    const customStatus = await db2.connectSqlite(customSqlite);
    assert.equal(customStatus.mode, 'sqlite');
    assert.equal(customStatus.sqlitePath, customSqlite);
    assert.equal(customStatus.albumCount, 0);
    assert.ok(fs.existsSync(customSqlite));

    // Delete from original DB check (re-connect original)
    const origStatus = await db2.connectSqlite(status.sqlitePath);
    assert.equal(origStatus.albumCount, 3);
    const deleted = await db2.deleteAlbum(created.id!);
    assert.equal(deleted, true);
    const afterDelete = await db2.getAlbum(created.id!);
    assert.equal(afterDelete, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CatalogDatabase.splitSqlStatements preserves CREATE TABLE albums despite leading SQL comments', () => {
  const mysqlSchema = fs.readFileSync(path.resolve(process.cwd(), 'server/schema.sql'), 'utf-8');
  const statements = CatalogDatabase.splitSqlStatements(mysqlSchema);
  assert.equal(statements.length, 3);
  assert.match(statements[0], /^CREATE TABLE IF NOT EXISTS albums\b/i);
  assert.match(statements[1], /^CREATE TABLE IF NOT EXISTS album_musicians\b/i);
  assert.match(statements[2], /^CREATE TABLE IF NOT EXISTS songs\b/i);
});

test('CatalogDatabase.importAlbumsDeduplicated skips database and in-batch duplicates', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'discbase-dedup-test-'));
  try {
    const db = new CatalogDatabase(tmpDir);
    await db.initialize();

    const existingDup = createEmptyAlbum();
    existingDup.catalog_number = 'gm-4314';
    existingDup.barcode = '5205299033028';
    existingDup.album_title = 'ζωντανα στα αραχωβιτικα';
    existingDup.album_artist = 'ΔΙΑΦΟΡΟΙ';
    existingDup.songs[0].title_gr = 'Ο ΛΙΟΥΛΙΟΣ';

    const uniqueNew = createEmptyAlbum();
    uniqueNew.catalog_number = 'GM 7777';
    uniqueNew.barcode = '5205299077771';
    uniqueNew.album_title = 'ΜΟΝΑΔΙΚΟΣ ΔΙΣΚΟΣ';
    uniqueNew.album_artist = 'ΚΑΛΛΙΤΕΧΝΗΣ 7777';
    uniqueNew.songs[0].title_gr = 'ΤΡΑΓΟΥΔΙ 7777';

    const batchDup = createEmptyAlbum();
    batchDup.catalog_number = 'GM7777';
    batchDup.barcode = '5205299077771';
    batchDup.album_title = 'μοναδικος δισκος';
    batchDup.album_artist = 'ΚΑΛΛΙΤΕΧΝΗΣ 7777';
    batchDup.songs[0].title_gr = 'ΤΡΑΓΟΥΔΙ 7777';

    const res1 = await db.importAlbumsDeduplicated([existingDup, uniqueNew, batchDup]);
    assert.equal(res1.imported.length, 1);
    assert.equal(res1.imported[0].catalog_number, 'GM 7777');
    assert.equal(res1.skipped.length, 2);
    assert.equal(res1.skipped[0].reason, 'database');
    assert.equal(res1.skipped[1].reason, 'batch');
    assert.equal(res1.failed.length, 0);

    const dupCheck = await db.findDuplicateAlbum(uniqueNew);
    assert.ok(dupCheck);
    assert.equal(dupCheck.catalog_number, 'GM 7777');

    const status = await db.getDbStatus();
    assert.equal(status.albumCount, 3);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CatalogDatabase.syncAlbumsAdditive inserts new and updates matching albums without ever deleting target records', async () => {
  const existingUnrelated = createEmptyAlbum();
  existingUnrelated.id = 1;
  existingUnrelated.catalog_number = 'GM 1000';
  existingUnrelated.barcode = '5205299100001';
  existingUnrelated.album_title = 'ΥΠΑΡΧΟΝ ΑΣΧΕΤΟ ΑΛΜΠΟΥΜ';
  existingUnrelated.album_artist = 'ΚΑΛΛΙΤΕΧΝΗΣ Α';
  existingUnrelated.notes = 'Keep me untouched';
  existingUnrelated.songs[0].title_gr = 'ΠΑΛΙΟ ΤΡΑΓΟΥΔΙ';

  const existingMatching = createEmptyAlbum();
  existingMatching.id = 2;
  existingMatching.catalog_number = 'GM 2000';
  existingMatching.barcode = '5205299200002';
  existingMatching.album_title = 'ΚΟΙΝΟ ΑΛΜΠΟΥΜ';
  existingMatching.album_artist = 'ΚΑΛΛΙΤΕΧΝΗΣ Β';
  existingMatching.notes = 'Old remote note';
  existingMatching.songs[0].title_gr = 'ΤΡΑΓΟΥΔΙ 2000';

  const targetStore = new Map<number, typeof existingUnrelated>([
    [1, existingUnrelated],
    [2, existingMatching],
  ]);
  let nextId = 3;
  let deleteCalls = 0;

  const makeTarget = () => ({
    listSummaries: async () =>
      Array.from(targetStore.values()).map((a) => ({
        id: a.id!,
        barcode: a.barcode,
        catalog_number: a.catalog_number,
        label: a.label,
        format: a.format,
        album_artist: a.album_artist,
        album_title: a.album_title,
        album_time: a.album_time,
        total_seconds: a.total_seconds,
        release_date: a.release_date,
        album_music_category: a.album_music_category,
        producer: a.producer,
        track_count: a.songs.length,
        full_track_count: a.songs.filter((s) => s.full_track).length,
        pot_pouri_count: a.songs.filter((s) => s.pot_pouri).length,
        musician_count: a.musicians.length,
        disc_count: 1,
        created_at: a.created_at,
        updated_at: a.updated_at,
      })),
    insertAlbum: async (album: typeof existingUnrelated) => {
      const id = nextId++;
      const copy = { ...album, id };
      targetStore.set(id, copy);
      return copy;
    },
    updateAlbum: async (id: number, album: typeof existingUnrelated) => {
      if (!targetStore.has(id)) return null;
      const copy = { ...album, id };
      targetStore.set(id, copy);
      return copy;
    },
    deleteAlbum: async () => {
      deleteCalls++;
      throw new Error('syncAlbumsAdditive must never delete records');
    },
  });

  const updatedMatch = createEmptyAlbum();
  updatedMatch.catalog_number = 'gm-2000';
  updatedMatch.barcode = '5205299200002';
  updatedMatch.album_title = 'ΚΟΙΝΟ ΑΛΜΠΟΥΜ';
  updatedMatch.album_artist = 'ΚΑΛΛΙΤΕΧΝΗΣ Β';
  updatedMatch.notes = 'Updated offline note';
  updatedMatch.songs[0].title_gr = 'ΤΡΑΓΟΥΔΙ 2000';
  updatedMatch.songs[0].notes = 'Updated track note';
  updatedMatch.songs[0].lyrics = 'Updated lyrics line';

  const brandNew = createEmptyAlbum();
  brandNew.catalog_number = 'GM 3000';
  brandNew.barcode = '5205299300003';
  brandNew.album_title = 'ΝΕΟ OFFLINE ΑΛΜΠΟΥΜ';
  brandNew.album_artist = 'ΚΑΛΛΙΤΕΧΝΗΣ Γ';
  brandNew.notes = 'Created offline';
  brandNew.songs[0].title_gr = 'ΤΡΑΓΟΥΔΙ 3000';

  const resUpdate = await CatalogDatabase.syncAlbumsAdditive(
    [updatedMatch, brandNew],
    makeTarget(),
    { updateExisting: true }
  );
  assert.equal(resUpdate.inserted, 1);
  assert.equal(resUpdate.updated, 1);
  assert.equal(resUpdate.skipped, 0);
  assert.equal(resUpdate.failed, 0);
  assert.equal(resUpdate.totalLocal, 2);
  assert.equal(deleteCalls, 0);
  assert.equal(targetStore.size, 3);
  assert.equal(targetStore.get(1)?.notes, 'Keep me untouched');
  assert.equal(targetStore.get(2)?.notes, 'Updated offline note');
  assert.equal(targetStore.get(2)?.songs[0].notes, 'Updated track note');
  assert.equal(targetStore.get(2)?.songs[0].lyrics, 'Updated lyrics line');
  assert.equal(targetStore.get(3)?.catalog_number, 'GM 3000');

  // Now verify updateExisting: false only inserts new albums and skips matching ones
  const updatedMatchAgain = { ...updatedMatch, notes: 'Should be skipped' };
  const anotherNew = createEmptyAlbum();
  anotherNew.catalog_number = 'GM 4000';
  anotherNew.barcode = '5205299400004';
  anotherNew.album_title = 'ΤΕΤΑΡΤΟ ΑΛΜΠΟΥΜ';
  anotherNew.album_artist = 'ΚΑΛΛΙΤΕΧΝΗΣ Δ';
  anotherNew.songs[0].title_gr = 'ΤΡΑΓΟΥΔΙ 4000';

  const resInsertOnly = await CatalogDatabase.syncAlbumsAdditive(
    [updatedMatchAgain, anotherNew],
    makeTarget(),
    { updateExisting: false }
  );
  assert.equal(resInsertOnly.inserted, 1);
  assert.equal(resInsertOnly.updated, 0);
  assert.equal(resInsertOnly.skipped, 1);
  assert.equal(resInsertOnly.failed, 0);
  assert.equal(targetStore.size, 4);
  assert.equal(targetStore.get(2)?.notes, 'Updated offline note');
  assert.equal(targetStore.get(4)?.catalog_number, 'GM 4000');
});

