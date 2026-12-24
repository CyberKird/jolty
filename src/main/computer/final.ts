// Skydive: which steps send something or delete it for good, so the user gets a few seconds to cancel them. Pure. It knows the
// usual ways only: a control by its name, Enter in a program that sends with Enter, a deleting command typed into a terminal by
// Jolty, Shift+Delete where that skips the bin. An icon without a name or an unknown program goes past it, which is why the model can
// (and is told to) mark a step with "confirm" as well.
import { isTerminal, type WinFacts } from './policy'

export type Final = 'send' | 'delete'
export const FINAL_SECONDS: Record<Final, number> = { send: 5, delete: 8 }

/** Names compared without case, accents, shortcuts in brackets, dots and invisible direction marks. */
const plain = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/\([^)]*\)/g, '')
    .replace(/[\p{M}\p{Cf}]/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase()

const words = (list: string): Set<string> => new Set(list.split('|').map(plain))

const SEND = words(
  'send|send now|send message|send email|send mail|send reply|send all|post|post now|publish|publish now|tweet|' +
    'trimite|trimite acum|trimite mesaj|trimite mesajul|trimite e-mailul|publică|publică acum|postează|' +
    'senden|jetzt senden|nachricht senden|absenden|veröffentlichen|posten|' +
    'envoyer|envoyer maintenant|envoyer le message|publier|' +
    'enviar|enviar ahora|enviar mensaje|enviar agora|enviar mensagem|publicar|postar|' +
    'invia|invia ora|invia messaggio|pubblica|kirim|kirim sekarang|kirim pesan|kirimkan|posting|' +
    'भेजें|अभी भेजें|संदेश भेजें|पोस्ट करें|إرسال|ارسال|إرسال الآن|إرسال الرسالة|إرسال رسالة|نشر|' +
    '送信|送信する|今すぐ送信|メッセージを送信|投稿|投稿する|보내기|전송|메시지 보내기|지금 보내기|게시|게시하기|' +
    'verzenden|wyślij|küldés|gönder|отправить|надіслати|发送|傳送'
)
const DELETE = words(
  'delete permanently|permanently delete|delete forever|delete for everyone|delete from server|empty recycle bin|empty bin|empty trash|empty trash now|empty bin now|' +
    'șterge definitiv|șterge permanent|ștergere definitivă|șterge pentru toți|golește coșul|golește coșul de reciclare|golire coș de reciclare|' +
    'endgültig löschen|dauerhaft löschen|für alle löschen|papierkorb leeren|' +
    'supprimer définitivement|supprimer pour tous|supprimer pour tout le monde|vider la corbeille|' +
    'eliminar permanentemente|eliminar definitivamente|eliminar para todos|vaciar papelera|vaciar papelera de reciclaje|vaciar la papelera de reciclaje|' +
    'elimina definitivamente|elimina per tutti|svuota cestino|svuota il cestino|' +
    'excluir permanentemente|excluir definitivamente|excluir para sempre|apagar para todos|esvaziar lixeira|' +
    'hapus permanen|hapus selamanya|hapus untuk semua orang|kosongkan recycle bin|kosongkan sampah|' +
    'हमेशा के लिए मिटाएं|हमेशा के लिए हटाएं|स्थायी रूप से हटाएं|حذف نهائي|حذف نهائيًا|حذف لدى الجميع|إفراغ سلة المحذوفات|' +
    '完全に削除|ごみ箱を空にする|全員から削除|영구 삭제|영구적으로 삭제|모두에게서 삭제|휴지통 비우기'
)

/** A click on a control with this name. */
export function finalClick(name: string | undefined): Final | undefined {
  const n = plain(name ?? '')
  return !n ? undefined : SEND.has(n) ? 'send' : DELETE.has(n) ? 'delete' : undefined
}

const CHAT_EXE = /^(discord|discordcanary|discordptb|vesktop|slack|telegram|whatsapp(\.root)?|signal|ms-teams|msteams|teams|messenger|skype|viber|wechat|weixin|element|beeper|zoom|line)\.exe$/i
const MAIL_EXE = /^(outlook|olk|hxoutlook|thunderbird|betterbird|mailbird|emclient)\.exe$/i
const BROWSER_EXE = /^(chrome|msedge|firefox|brave|vivaldi|opera|opera_gx|arc|zen|librewolf|chromium)\.exe$/i
const CHAT_TITLE = /\b(whatsapp|messenger|discord|slack|telegram|microsoft teams|google chat|instagram|signal)\b/i
const MAIL_TITLE = /\b(gmail|outlook|proton ?mail|yahoo mail|mail)\b/i
const SEARCH = /(search|find|filter|caut|filtr|such|recherch|rechercher|busc|cerca|trova|procur|pesquis|cari|खोज|بحث|検索|검색)/i
/** Programs where Shift+Delete skips the bin. In an editor the same keys cut a line. */
const BIN_SKIP = /^(explorer|outlook|olk|thunderbird)\.exe$/i
const BIN_TITLE = /(recycle bin|coș de reciclare|coşul de reciclare|papierkorb|corbeille|papelera|cestino|lixeira|keranjang sampah|रीसायकल बिन|سلة المحذوفات|ごみ箱|휴지통)/i

const shell = (w: WinFacts): boolean => BROWSER_EXE.test(w.exe) || /^applicationframehost\.exe$/i.test(w.exe)
const isChat = (w: WinFacts): boolean => CHAT_EXE.test(w.exe) || (shell(w) && CHAT_TITLE.test(w.title))
const isMail = (w: WinFacts): boolean => MAIL_EXE.test(w.exe) || (shell(w) && MAIL_TITLE.test(w.title))

const COMMAND =
  /(?:^|[;&|({]\s*|\b(?:sudo|xargs|call|start)\s+)(?:rm|rmdir|rd|del|erase|shred|unlink|format|diskpart|mkfs\S*|remove-item|ri|clear-recyclebin|clear-content)(?=\s|$)|\bfind\b.*\s-delete\b|\bgit\s+(?:clean\s+-\w*f|reset\s+--hard|branch\s+-D|push\s.*(?:--force|\s-f\b))|\b(?:drop|truncate)\s+(?:table|database|schema)\b|\bdelete\s+from\b/im
export const deletes = (command: string): boolean => COMMAND.test(command.trim())

/** Text typed into a window: a line break in it presses Enter. `before` is what Jolty typed there earlier on the same line. */
export function finalText(text: string, w: WinFacts, field?: string, before = ''): Final | undefined {
  if (!/[\r\n]/.test(text)) return undefined
  if (isTerminal(w)) return deletes(before + text) ? 'delete' : undefined
  return isChat(w) && !SEARCH.test(field ?? '') ? 'send' : undefined
}

const [SHIFT, CTRL, ALT, ENTER, DEL] = [0x10, 0x11, 0x12, 0x0d, 0x2e]

/** A key or chord pressed in a window. `before` is what Jolty typed on this line of a terminal. */
export function finalKeys(vks: number[], w: WinFacts, field?: string, before = ''): Final | undefined {
  const has = (vk: number): boolean => vks.includes(vk)
  if (has(ENTER) && !has(SHIFT) && !has(ALT)) {
    if (isTerminal(w)) return deletes(before) ? 'delete' : undefined
    if (has(CTRL)) return isChat(w) || isMail(w) ? 'send' : undefined
    return isChat(w) && !SEARCH.test(field ?? '') ? 'send' : undefined
  }
  if (has(DEL) && !has(CTRL) && !has(ALT)) return (has(SHIFT) && BIN_SKIP.test(w.exe)) || (/^explorer\.exe$/i.test(w.exe) && BIN_TITLE.test(w.title)) ? 'delete' : undefined
  return undefined
}
