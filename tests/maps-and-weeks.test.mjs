import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isAllowedMapsHost,
  extractCoordsAndPlaceFromMapsPayload,
} from '../src/lib/mapsLinkResolverCore.js';
import {
  extractCoordinates,
  extractFirstShortMapsUrl,
  formatResolvedAddressForForm,
  formatAddressForDisplay,
  buildGoogleMapsDirectionsUrl,
  normalizeDeliveryLocation,
} from '../src/lib/locationUtils.js';
import {
  FIVE_BY_TWO_START_ISO,
  isFiveByTwoWeek,
  getWorkWeekEndDate,
  getWeekColumnKeysForWeek,
  parseBoardDate,
  formatIsoBoardDate,
  getColumnKeyFromDate,
  getWeekDayDateStr,
  buildScheduledColumnValue,
  extractScheduledDateFromItem,
  extractCardCreatedDisplay,
  groupItemsByWeekColumns,
} from '../src/lib/kanbanWeekUtils.js';
import {
  normalizeLegacyArchiveRows,
  mergeHistoricalAndLiveRecords,
} from '../src/lib/legacyDeliveries.js';

test('mapsLinkResolverCore: validates allowed Google Maps domains and extracts exact !3d/!4d + DMS coordinates', () => {
  assert.equal(isAllowedMapsHost('https://maps.app.goo.gl/z1pJHdj7ZtYU5QWP6'), true);
  assert.equal(isAllowedMapsHost('https://goo.gl/maps/abc123'), true);
  assert.equal(isAllowedMapsHost('https://www.google.com/maps/place/Test'), true);
  assert.equal(isAllowedMapsHost('https://evil.example.com/maps.app.goo.gl'), false);
  assert.equal(isAllowedMapsHost('http://127.0.0.1:8080/internal'), false);

  const sampleFinalUrl =
    "https://www.google.com/maps/place/5%C2%B010'22.7%22S+37%C2%B019'59.3%22W/@-5.1729276,-37.3350349,17z/data=!3m1!1e3!4m4!3d-5.1729597!4d-37.3331252";
  const parsed = extractCoordsAndPlaceFromMapsPayload(sampleFinalUrl, '');
  assert.equal(parsed.lat, -5.17296);
  assert.equal(parsed.lng, -37.333125);
});

test('locationUtils: parses short links, formats readable GPS addresses, builds accurate directions and normalizes resolved hubs', () => {
  const mixedInput = 'Sítio Tiradentes\nhttps://maps.app.goo.gl/ddWfUfcr2YxwMhW36';
  assert.equal(extractFirstShortMapsUrl(mixedInput), 'https://maps.app.goo.gl/ddWfUfcr2YxwMhW36');

  const resolvedStub = {
    ok: true,
    lat: -5.17296,
    lng: -37.333125,
    formattedAddress: 'Avenida Alberto Maranhão, Barrocas, Mossoró - RN',
    neighborhood: 'Barrocas',
    city: 'Mossoró',
    state: 'RN',
  };
  const converted = formatResolvedAddressForForm(mixedInput, resolvedStub);
  assert.ok(converted.includes('Avenida Alberto Maranhão'));
  assert.ok(converted.includes('(GPS: -5.172960, -37.333125)'));
  assert.ok(converted.includes('Obs: Sítio Tiradentes'));

  const coordsFromTag = extractCoordinates(converted);
  assert.deepEqual(coordsFromTag, { lat: -5.17296, lng: -37.333125 });

  const dirUrl = buildGoogleMapsDirectionsUrl(converted);
  assert.equal(dirUrl, 'https://www.google.com/maps/dir/?api=1&destination=-5.17296,-37.333125');

  const cardDisplayFromSaved = formatAddressForDisplay(converted);
  assert.equal(cardDisplayFromSaved.hasExactGps, true);
  assert.ok(!cardDisplayFromSaved.text.includes('(GPS:'));
  assert.ok(cardDisplayFromSaved.text.includes('Avenida Alberto Maranhão, Barrocas, Mossoró - RN'));

  const shortCache = {
    'https://maps.app.goo.gl/z1pJHdj7ZtYU5QWP6': {
      ok: true,
      lat: -5.17296,
      lng: -37.333125,
      formattedAddress: 'Avenida Alberto Maranhão, Alto da Conceição, Mossoró - RN',
      neighborhood: 'Alto da Conceição',
      city: 'Mossoró',
      state: 'RN',
    },
  };
  const cardDisplayLegacyShort = formatAddressForDisplay('https://maps.app.goo.gl/z1pJHdj7ZtYU5QWP6', shortCache);
  assert.equal(cardDisplayLegacyShort.hasExactGps, true);
  assert.equal(cardDisplayLegacyShort.isPendingShortLink, false);
  assert.equal(cardDisplayLegacyShort.text, 'Avenida Alberto Maranhão, Alto da Conceição, Mossoró - RN');
  assert.equal(
    buildGoogleMapsDirectionsUrl('https://maps.app.goo.gl/z1pJHdj7ZtYU5QWP6', shortCache),
    'https://www.google.com/maps/dir/?api=1&destination=-5.17296,-37.333125'
  );
  const loc = normalizeDeliveryLocation(
    { endereco: 'https://maps.app.goo.gl/z1pJHdj7ZtYU5QWP6', cliente: 'Queiroz' },
    shortCache
  );
  assert.equal(loc.isShortUrl, false);
  assert.ok(loc.key.startsWith('gps:'));
  assert.ok(loc.label.includes('Alto da Conceição'));
  assert.deepEqual(loc.explicitCoords, { lat: -5.17296, lng: -37.333125 });
});

test('kanbanWeekUtils: accurately separates past weeks, current week rollover, and future scheduled dates', () => {
  const refToday = parseBoardDate('2026-11-18'); // Wednesday of week 2026-11-16..2026-11-21
  assert.equal(getColumnKeyFromDate('2026-11-26'), 'quinta');
  assert.equal(getColumnKeyFromDate('2026-11-22'), 'atualizacoes'); // Sunday maps to atualizacoes

  assert.equal(getWeekDayDateStr('quinta', parseBoardDate('2026-11-23')), '2026-11-26');
  assert.equal(buildScheduledColumnValue('quinta', '2026-11-26'), 'quinta|2026-11-26');
  assert.equal(extractScheduledDateFromItem({ coluna: 'quinta|2026-11-26' }, 'entrega'), '2026-11-26');

  const sampleItems = [
    // Past week concluded (week 2026-11-09..14)
    { id: 1, status: 'concluido', coluna: 'terca', data_registro: '2026-11-10', data_conclusao: '2026-11-10', cliente: 'Passada Concluída' },
    // Past week still pending -> rolls over to Atualizações in current week
    { id: 2, status: 'pendente', coluna: 'sexta', data_registro: '2026-11-13', cliente: 'Passada Pendente' },
    // Current week item (Wednesday 2026-11-18)
    { id: 3, status: 'pendente', coluna: 'quarta', data_registro: '2026-11-18', cliente: 'Atual Quarta' },
    // Future scheduled delivery (Thursday next week 2026-11-26)
    { id: 4, status: 'pendente', coluna: 'quinta|2026-11-26', data_registro: '2026-11-26', cliente: 'Futura Agendada' },
  ];

  // 1. Current week view (2026-11-16..21): hides concluded past (#1) AND hides future scheduled (#4), rolls over #2 to Atualizações
  const currentGrouped = groupItemsByWeekColumns({
    items: sampleItems,
    type: 'entrega',
    weekStart: parseBoardDate('2026-11-16'),
    weekEnd: parseBoardDate('2026-11-21'),
    referenceToday: refToday,
  });
  assert.deepEqual(currentGrouped.atualizacoes.map((x) => x.id), [2]);
  assert.deepEqual(currentGrouped.quarta.map((x) => x.id), [3]);
  assert.deepEqual(currentGrouped.quinta.map((x) => x.id), []);

  // 2. Past week view (2026-11-09..14): shows historical items (#1 in terca, #2 in sexta) cleanly
  const pastGrouped = groupItemsByWeekColumns({
    items: sampleItems,
    type: 'entrega',
    weekStart: parseBoardDate('2026-11-09'),
    weekEnd: parseBoardDate('2026-11-14'),
    referenceToday: refToday,
  });
  assert.deepEqual(pastGrouped.terca.map((x) => x.id), [1]);
  assert.deepEqual(pastGrouped.sexta.map((x) => x.id), [2]);
  assert.deepEqual(pastGrouped.atualizacoes.map((x) => x.id), []);

  // 3. Future week view (2026-11-23..28): shows future scheduled item (#4) inside Quinta
  const futureGrouped = groupItemsByWeekColumns({
    items: sampleItems,
    type: 'entrega',
    weekStart: parseBoardDate('2026-11-23'),
    weekEnd: parseBoardDate('2026-11-28'),
    referenceToday: refToday,
  });
  assert.deepEqual(futureGrouped.quinta.map((x) => x.id), [4]);
  assert.deepEqual(futureGrouped.quarta.map((x) => x.id), []);
  assert.equal(formatIsoBoardDate(parseBoardDate('2026-11-26')), '2026-11-26');
});

test('kanbanWeekUtils: keeps immutable creation date and time fixed even when moved across weekday columns', () => {
  // Created locally on 18/11 at 17:23, even if legacy data_registro was previously overwritten to 19/11
  const createdLocalIso = '2026-11-18T17:23:03';
  const movedLegacyCard = {
    id: 323,
    cliente: 'EDU SERVICE',
    status: 'pendente',
    coluna: 'quinta|2026-11-19',
    data_registro: '2026-11-19',
    hora_registro: '17:23:03',
    created_at: createdLocalIso,
  };

  const displayMoved = extractCardCreatedDisplay(movedLegacyCard);
  assert.equal(displayMoved.dateLabel, '18/11');
  assert.equal(displayMoved.timeLabel, '17:23');

  // Card moved to Quinta 19/11 MUST still render in Quinta column of active week while showing 18/11 17:23
  const groupedThisWeek = groupItemsByWeekColumns({
    items: [movedLegacyCard],
    type: 'entrega',
    weekStart: parseBoardDate('2026-11-16'),
    weekEnd: parseBoardDate('2026-11-21'),
    referenceToday: parseBoardDate('2026-11-19'),
  });
  assert.deepEqual(groupedThisWeek.quinta.map((c) => c.id), [323]);
  assert.equal(groupedThisWeek.quarta.length, 0);

  // Fallback without created_at uses data_registro + hora_registro cleanly
  const noCreatedAtDisplay = extractCardCreatedDisplay({
    data_registro: '2026-11-18',
    hora_registro: '08:05:12',
  });
  assert.equal(noCreatedAtDisplay.dateLabel, '18/11');
  assert.equal(noCreatedAtDisplay.timeLabel, '08:05');
});

test('legacyDeliveries + kanbanWeekUtils: normalizes both pre-Sept deliveries and coletas with clean weekday columns', () => {
  const sampleSheets = [
    {
      id: '1773151470255',
      boardType: 'entrega',
      dataRegistro: '10/03/2026', // Tuesday
      horaRegistro: '11:04',
      cliente: 'MAGNO KELLES DE ARAUJO',
      status: 'concluido',
      dataConclusao: '10/03/2026',
      coluna: '',
    },
    {
      id: '1785930000001',
      boardType: 'coleta',
      dataRegistro: '04/08/2026', // Tuesday
      horaRegistro: '09:15',
      fornecedor: 'SUCATA OESTE - ROLL ON',
      tipo: 'Busca',
      status: 'pendente',
      coluna: 'terca|1785812400000',
    },
    {
      id: '1788864185992',
      boardType: 'coleta',
      dataRegistro: '08/09/2026', // Post-cutover -> ignored to prevent duplicate with Supabase
      fornecedor: 'NELLY',
      status: 'pendente',
      coluna: 'terca|1788750000000',
    },
  ];

  const { deliveries, collections } = normalizeLegacyArchiveRows(sampleSheets);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].id, 'legacy-1773151470255');
  assert.equal(deliveries[0].coluna, 'terca');
  assert.equal(deliveries[0].isHistorical, true);

  assert.equal(collections.length, 1);
  assert.equal(collections[0].id, 'legacy-col-1785930000001');
  assert.equal(collections[0].coluna_kanban, 'terca');
  assert.equal(collections[0].fornecedor, 'SUCATA OESTE - ROLL ON');
  assert.equal(collections[0].isHistorical, true);

  // Verify March & August weeks populate properly inside Kanban past-week view
  const marchGrouped = groupItemsByWeekColumns({
    items: mergeHistoricalAndLiveRecords([], deliveries),
    type: 'entrega',
    weekStart: parseBoardDate('2026-03-09'),
    weekEnd: parseBoardDate('2026-03-14'),
    referenceToday: parseBoardDate('2026-12-07'),
  });
  assert.deepEqual(marchGrouped.terca.map((d) => d.id), ['legacy-1773151470255']);

  const augGrouped = groupItemsByWeekColumns({
    items: mergeHistoricalAndLiveRecords([], collections),
    type: 'coleta',
    weekStart: parseBoardDate('2026-08-03'),
    weekEnd: parseBoardDate('2026-08-08'),
    referenceToday: parseBoardDate('2026-12-07'),
  });
  assert.deepEqual(augGrouped.terca.map((c) => c.id), ['legacy-col-1785930000001']);
});

test('kanbanWeekUtils: enforces 5x2 (Mon–Fri) from 2026-12-14 onward while preserving historical 6x1 (Mon–Sat) weeks', () => {
  assert.equal(FIVE_BY_TWO_START_ISO, '2026-12-14');

  // Historical week 2026-12-07..2026-12-12 stays 6x1 (Mon–Sat)
  assert.equal(isFiveByTwoWeek('2026-12-07'), false);
  assert.equal(isFiveByTwoWeek('2026-12-12'), false);
  assert.equal(formatIsoBoardDate(getWorkWeekEndDate('2026-12-07')), '2026-12-12');
  assert.equal(getWeekColumnKeysForWeek('2026-12-07').includes('sabado'), true);
  assert.equal(getWeekColumnKeysForWeek('2026-12-07').length, 7);
  assert.equal(getColumnKeyFromDate('2026-12-12'), 'sabado');

  // New 5x2 weeks starting 2026-12-14 onward run Mon–Fri (no Saturday column)
  assert.equal(isFiveByTwoWeek('2026-12-14'), true);
  assert.equal(isFiveByTwoWeek('2026-12-17'), true);
  assert.equal(isFiveByTwoWeek('2026-12-21'), true);
  assert.equal(formatIsoBoardDate(getWorkWeekEndDate('2026-12-14')), '2026-12-18');
  assert.equal(getWeekColumnKeysForWeek('2026-12-14').includes('sabado'), false);
  assert.equal(getWeekColumnKeysForWeek('2026-12-14').length, 6);
  assert.equal(getColumnKeyFromDate('2026-12-19'), 'atualizacoes');

  // Historical week grouping keeps Saturday deliveries inside `sabado` column
  const sampleItems = [
    { id: 410, status: 'concluido', coluna: 'sabado|2026-12-12', data_registro: '2026-12-10', data_conclusao: '2026-12-12', cliente: 'POSTO MAISA' },
    { id: 501, status: 'pendente', coluna: 'quinta|2026-12-17', data_registro: '2026-12-17', cliente: 'ENTREGA 5X2' },
    { id: 502, status: 'pendente', coluna: 'sabado|2026-12-19', data_registro: '2026-12-17', cliente: 'REDIRECIONADA ATUALIZACOES' },
  ];

  const pastWeek6x1 = groupItemsByWeekColumns({
    items: sampleItems,
    type: 'entrega',
    weekStart: parseBoardDate('2026-12-07'),
    weekEnd: parseBoardDate('2026-12-12'),
    referenceToday: parseBoardDate('2026-12-17'),
  });
  assert.deepEqual(pastWeek6x1.sabado.map((d) => d.id), [410]);

  // Current 5x2 week keeps Thursday item in `quinta` and routes any `sabado` item safely to `atualizacoes` (zero lost cards)
  const currentWeek5x2 = groupItemsByWeekColumns({
    items: sampleItems,
    type: 'entrega',
    weekStart: parseBoardDate('2026-12-14'),
    weekEnd: parseBoardDate('2026-12-18'),
    referenceToday: parseBoardDate('2026-12-19'), // Even when viewing on Saturday of this week
  });
  assert.deepEqual(currentWeek5x2.quinta.map((d) => d.id), [501]);
  assert.deepEqual(currentWeek5x2.atualizacoes.map((d) => d.id), [502]);
  assert.deepEqual(currentWeek5x2.sabado, []);
});

