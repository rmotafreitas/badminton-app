import { ApiError, NetworkError } from "@/app/api";
import { type Language, useDictionary, useLanguage } from "@/shared/i18n";
import { fmt, type uiEnUS } from "@/shared/i18n/ui";

/**
 * The API answers in English, with a stable `code` per rule. In Portuguese the code picks the text here; the few
 * generic ones left (`forbidden`, `not_found`, `conflict`: "not allowed" and "not there" with nothing more to say)
 * get a plain sentence for their HTTP status. A new code on the server needs its line here (a test checks it).
 * In English the server's own message is shown: it is already the specific one. `{detail}` is that message, for the
 * few codes whose text names a field.
 */
const PT: Readonly<Record<string, string>> = {
  // Games
  invalid_lineup: "Este jogo não pode ser guardado assim: confirma os jogadores de cada equipa e o resultado.",
  score_draw: "Um set não pode acabar empatado.",
  score_max30: "Um set acaba no máximo aos 30.",
  score_winBy2: "Um set ganha-se por 2 pontos (ou 30–29).",
  score_tooLow: "O vencedor precisa de pelo menos 5 pontos.",
  duplicate_game: "Este resultado foi registado há instantes.",
  game_id_taken: "Não foi possível guardar o jogo. Fecha e tenta de novo.",
  unknown_player: "Alguns jogadores já não existem.",
  player_not_in_club: "Os jogadores têm de ser membros do clube do jogo.",
  system_admin_player: "Os administradores do sistema não jogam.",
  other_club_game: "Só podes registar jogos do teu clube.",
  not_your_game: "Os jogadores só podem registar jogos em que jogaram.",
  game_not_found: "Este jogo já não existe, ou não o podes ver.",
  invalid_period: "Um resumo é de um mês ou de um ano.",
  invalid_time_zone: "Fuso horário desconhecido.",
  // Clubs and members
  club_has_games: "Este clube tem jogos registados, por isso não pode ser apagado.",
  system_admin_no_club: "Os administradores do sistema gerem a plataforma: não pertencem a clubes.",
  system_admin_not_member: "Os administradores do sistema gerem a plataforma: não são membros de clubes.",
  last_club_admin: "Um clube precisa de pelo menos um administrador ativo. Torna outra pessoa administradora primeiro.",
  contact_required: "Indica um email ou um número de telemóvel.",
  already_member: "Já é membro deste clube.",
  in_other_club: "Esta pessoa pertence a outro clube. Pede a um administrador do sistema para a mudar.",
  self_deactivate: "Não podes desativar a tua própria conta.",
  self_anonymise: "Não podes anonimizar a tua própria conta.",
  not_exportable: "Esta tabela não pode ser exportada.",
  club_not_found: "Este clube não existe, ou não o podes ver.",
  not_a_member: "Esta pessoa não é membro do clube.",
  member_not_found: "Este membro não existe, ou não o podes ver.",
  invalid_club_name: "O nome de um clube tem entre 2 e 80 caracteres.",
  // Accounts and sign-in
  invalid_email: "Esse email não parece estar certo.",
  email_taken: "Já existe outra conta com este email.",
  invalid_phone: "Esse número de telemóvel não parece estar certo.",
  phone_taken: "Já existe outra conta com este número de telemóvel.",
  self_demote: "Não podes retirar o teu próprio papel de administrador.",
  self_delete: "Não podes apagar a tua própria conta.",
  user_has_history: "Esta conta tem jogos ou gravações: desativa-a em vez de a apagar.",
  provider_unavailable: "Esta forma de iniciar sessão está desligada.",
  invalid_code: "Este código ou ligação é inválido ou expirou.",
  invalid_credentials: "Email/telemóvel ou palavra-passe errados.",
  oauth_failed: "O início de sessão com Google falhou. Tenta de novo.",
  unauthenticated: "Inicia sessão para continuar.",
  no_account: "Não encontrámos nenhuma conta. Pede ao administrador do teu clube para criar uma.",
  account_deactivated: "Esta conta está desativada.",
  missing_credential: "O início de sessão com Google falhou. Tenta de novo.",
  user_not_found: "Esta conta não existe.",
  // Passwords and sign-in links
  password_too_short: "Usa pelo menos 8 caracteres.",
  password_too_long: "Usa no máximo 64 caracteres.",
  password_invalid_characters: "A palavra-passe tem caracteres que não se conseguem escrever.",
  password_like_account: "Não uses o teu nome, email ou número de telemóvel como palavra-passe.",
  password_too_common: "Essa palavra-passe é demasiado comum. Escolhe algo menos óbvio.",
  wrong_password: "A palavra-passe atual está errada.",
  link_invalid: "Esta ligação é inválida ou expirou. Pede uma nova.",
  own_account: "Muda a tua palavra-passe e os teus dispositivos na página da tua conta.",
  phone_needed: "Adiciona primeiro o número de telemóvel: é com ele que a pessoa entra.",
  device_not_found: "Esse dispositivo já não tem sessão iniciada.",
  season_exists: "O clube já tem uma época com esse nome.",
  season_current: "Torne outra época a atual antes de apagar esta.",
  season_in_use: "Há inscrições nesta época: não pode ser apagada.",
  season_not_found: "Essa época já não existe.",
  invalid_season: "Verifique o nome, as datas e as quotas da época.",
  invalid_category: "Verifique os nomes das categorias.",
  category_in_use: "Há inscrições nessa categoria: não pode ser removida.",
  unknown_collection: "Essa coleção não faz parte das cópias de segurança.",
  invalid_cursor: "Página inválida.",
  // Profiles and training
  profile_not_found: "Este perfil não existe, ou não o podes ver.",
  invalid_name: "Um nome tem entre 1 e 80 caracteres.",
  invalid_birthday: "Indica uma data de nascimento válida.",
  bio_too_long: "A biografia tem no máximo 500 caracteres.",
  review_not_found: "Este treino já não existe.",
  invalid_date: "A data não é válida.",
  invalid_effort: "O esforço é um número inteiro de 1 a 10.",
  note_too_long: "Uma nota tem no máximo 1000 caracteres.",
  // Registrations
  invalid_details: "Alguns dados não são válidos ({detail}).",
  no_club: "Primeiro entra num clube: a ficha é do clube.",
  registration_approved: "A inscrição desta época já está aprovada.",
  not_signed: "Regista primeiro a ficha assinada.",
  storage_unavailable: "O armazenamento de ficheiros ainda não está configurado.",
  bad_file_type: "Envia um PDF ou uma fotografia.",
  file_too_big: "O ficheiro é demasiado grande (20 MB no máximo).",
  registration_not_found: "Esta inscrição não existe, ou não a podes ver.",
  no_scan: "Ainda não foi enviada nenhuma ficha digitalizada.",
  invalid_file_key: "Esse ficheiro não pertence aqui. Envia-o de novo.",
  // Rally analysis
  pin_limit: "Já fixaste o número máximo de vídeos.",
  quota_exceeded: "Armazenamento cheio: apaga ou desafixa vídeos antigos primeiro.",
  locked: "Outro dispositivo está a analisar esta sessão.",
  session_not_found: "Esta sessão não existe, ou não a podes ver.",
  not_recorder: "Só quem gravou esta sessão pode fazer isto.",
  video_private: "O vídeo é privado dos jogadores.",
  analysis_private: "A análise completa é privada dos jogadores.",
  no_video: "Esta sessão não tem vídeo.",
  no_analysis: "Esta sessão ainda não tem análise.",
  invalid_session: "Os dados desta sessão não são válidos.",
  video_unsupported: "Esse tipo de vídeo não é suportado.",
  video_too_large: "O vídeo é demasiado grande.",
  // Data
  bad_filter: "Esse filtro não é válido.",
  bad_view: "Essa vista não existe.",
  table_not_found: "Essa tabela não existe, ou não a podes ver.",
  bad_json: "O pedido não está bem formado.",
  export_too_big: "A exportação tem demasiadas linhas.",
  bad_related: "Essa relação não existe.",
  field_not_editable: "Esse campo não pode ser alterado aqui.",
  invalid_value: "Valor inválido ({detail}).",
  // Images
  image_changed: "A imagem mudou durante o envio. Tenta de novo.",
  invalid_image: "Esse ficheiro não é uma imagem que consigamos ler.",
  file_too_large: "A imagem é demasiado grande.",
  unknown_field: "Esse campo de imagem não existe.",
  image_unsupported: "Usa uma imagem JPEG, PNG, WebP, AVIF ou GIF.",
  image_too_large: "Essa imagem tem demasiados píxeis. Usa uma mais pequena.",
  validation_failed: "Alguns campos não são válidos.",
};

/** For the test that checks each code against the backend. */
export const PT_ERROR_CODES = Object.keys(PT);

type ErrorTexts = (typeof uiEnUS)["errors"];

const byStatus = (status: number, t: ErrorTexts): string =>
  status === 401
    ? t.signIn
    : status === 403
      ? t.denied
      : status === 404
        ? t.gone
        : status === 409
          ? t.conflict
          : status === 413
            ? t.tooLarge
            : status >= 500
              ? t.server
              : t.refused;

/** What to tell the person when a request fails, in their language. Never empty, never a stack trace. */
export function errorText(error: unknown, lang: Language, t: ErrorTexts): string {
  if (error instanceof NetworkError) return t.network;
  if (!(error instanceof ApiError)) return t.title;
  if (error.status === 429) {
    const seconds = error.retryAfterSeconds ?? 0;
    if (seconds <= 0) return t.tooMany;
    return seconds < 90 ? fmt(t.tooManySeconds, { n: seconds }) : fmt(t.tooManyMinutes, { n: Math.ceil(seconds / 60) });
  }
  // Not one of our answers (a proxy's page, a crashed function): the message is ours and English-only.
  if (error.code === "unknown_error" || error.code === "internal") return byStatus(error.status, t);
  if (lang === "en-US") return error.message || byStatus(error.status, t);
  const text = PT[error.code];
  return text ? fmt(text, { detail: error.message }) : byStatus(error.status, t);
}

/** `const say = useErrorMessage(); toast.error(say(error))`. */
export function useErrorMessage(): (error: unknown) => string {
  const { lang } = useLanguage();
  const t = useDictionary().ui.errors;
  return (error) => errorText(error, lang, t);
}
