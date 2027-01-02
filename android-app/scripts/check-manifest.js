// Controllo di sicurezza del manifest Android (eseguito dalla build e dai test).
// L'app non deve lavorare in background se non:
//  - il percorso GPS (TrackingService), il rilevamento delle antenne (CellService), la misura del widget Altitudine
//    (AltitudeService) e il widget Tempo reale (LiveService): servizi in primo piano di tipo «location», con notifica,
//    avviati solo dall'utente;
//  - i widget (ricevitori del launcher) e il ricevitore che riprogramma le loro sveglie giornaliere dopo il riavvio.
// Vietati: posizione in background, sveglie esatte, esenzione dalla batteria, sovrapposizioni, altri servizi/ricevitori,
// numero di telefono, chiamate, SMS e contatti («Telefono» è ammesso solo in lettura dello stato, per la seconda SIM).
const fs = require('fs');
const path = require('path');

const SERVICES = ['.TrackingService', '.AltitudeService', '.LiveService', '.CellService'];
const RECEIVERS = ['.SkyWidget', '.MoonWidget', '.SunWidget', '.WeatherWidget', '.AltitudeWidget', '.GpxWidget', '.LiveWidget', '.NetWidget', '.WidgetScheduler$BootReceiver'];
const FORBIDDEN = ['SCHEDULE_EXACT_ALARM', 'USE_EXACT_ALARM', 'REQUEST_IGNORE_BATTERY_OPTIMIZATIONS', 'ACCESS_BACKGROUND_LOCATION', 'SYSTEM_ALERT_WINDOW',
    'READ_PHONE_NUMBERS', 'CALL_PHONE', 'PROCESS_OUTGOING_CALLS', 'READ_CALL_LOG', 'WRITE_CALL_LOG', 'ANSWER_PHONE_CALLS', 'READ_PRIVILEGED_PHONE_STATE', 'READ_PRECISE_PHONE_STATE', 'MODIFY_PHONE_STATE',
    'READ_SMS', 'SEND_SMS', 'RECEIVE_SMS', 'READ_CONTACTS', 'WRITE_CONTACTS', 'RECORD_AUDIO'];
const BOOT_ACTIONS = ['android.intent.action.BOOT_COMPLETED', 'android.intent.action.MY_PACKAGE_REPLACED', 'android.intent.action.TIME_SET', 'android.intent.action.TIMEZONE_CHANGED'];

function check(xml) {
    const errors = [];
    const flat = xml.replace(/\n/g, ' ');
    const tags = (name) => [...flat.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'g'))].map(m => m[0]);
    const attr = (tag, a) => { const m = tag.match(new RegExp(`android:${a}="([^"]*)"`)); return m ? m[1] : null; };
    FORBIDDEN.forEach(p => { if (flat.includes(p)) errors.push('Permesso vietato: ' + p); });
    tags('service').forEach(t => {
        const n = attr(t, 'name');
        if (!SERVICES.includes(n)) errors.push('Servizio non ammesso: ' + n);
        if (attr(t, 'foregroundServiceType') !== 'location') errors.push(n + ' deve essere un servizio in primo piano di tipo location');
        if (attr(t, 'exported') !== 'false') errors.push(n + ' non deve essere esportato');
    });
    const recv = [...flat.matchAll(/<receiver\b[^>]*>([\s\S]*?)<\/receiver>/g)];
    if (tags('receiver').length !== recv.length) errors.push('Ricevitore senza chiusura');
    recv.forEach(m => {
        const open = m[0].match(/<receiver\b[^>]*>/)[0], body = m[1], n = attr(open, 'name');
        if (!RECEIVERS.includes(n)) errors.push('Ricevitore non ammesso: ' + n);
        if (attr(open, 'exported') !== 'false') errors.push(n + ' non deve essere esportato');
        const actions = [...body.matchAll(/<action\s+android:name="([^"]+)"/g)].map(a => a[1]);
        if (n === '.WidgetScheduler$BootReceiver') actions.forEach(a => { if (!BOOT_ACTIONS.includes(a)) errors.push('Azione non ammessa per ' + n + ': ' + a); });
        else if (actions.join() !== 'android.appwidget.action.APPWIDGET_UPDATE') errors.push(n + ': ammesso solo APPWIDGET_UPDATE');
    });
    if (/RECEIVE_BOOT_COMPLETED/.test(flat) && !recv.some(m => /WidgetScheduler\$BootReceiver/.test(m[0]))) errors.push('RECEIVE_BOOT_COMPLETED senza il ricevitore dei widget');
    (flat.match(/android\.permission\.FOREGROUND_SERVICE_[A-Z_]+/g) || []).forEach(p => { if (p !== 'android.permission.FOREGROUND_SERVICE_LOCATION') errors.push('Ammesso solo FOREGROUND_SERVICE_LOCATION: ' + p); });
    if (!/android:allowBackup="false"/.test(flat)) errors.push('allowBackup non è false');
    if (!/android:usesCleartextTraffic="false"/.test(flat)) errors.push('traffico in chiaro non disattivato');
    return errors;
}

if (require.main === module) {
    const file = process.argv[2] || path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
    const errors = check(fs.readFileSync(file, 'utf8'));
    if (errors.length) { errors.forEach(e => console.log('::error::' + e)); process.exit(1); }
    console.log('OK: servizi solo in primo piano con notifica (percorso GPS, antenne, misura altitudine, tempo reale), ricevitori solo dei widget e del riavvio, '
        + 'nessuna posizione in background né sveglia esatta, backup disattivato, solo HTTPS');
}
module.exports = { check };
