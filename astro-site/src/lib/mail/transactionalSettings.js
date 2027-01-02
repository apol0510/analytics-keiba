/**
 * 本人の手続きに必要なメール（ログイン・登録・申込と入金・契約・退会・お問い合わせの控えと返信）の送信設定。
 *
 * 配信停止（SendGrid の Global Unsubscribe）はお知らせ・営業のメールを止めるためのもの。同じ SendGrid アカウントの
 * 別サイトの停止も共有されるので、この設定が無いとログインや入金確認のメールまで破棄される（2027-01-02 に KI で発生）。
 *
 * 🔴 外すのは配信停止だけ。迷惑メール報告・不達（bounce）の抑止は残す。
 * 🔴 bypass_list_management と同時に指定しない（SendGrid が 400 で拒否する。enable: false でも不可）。
 * 🔴 メルマガ・営業・割引の案内では使わない。
 */
export const TRANSACTIONAL_MAIL_SETTINGS = Object.freeze({
  bypass_unsubscribe_management: Object.freeze({ enable: true }),
});
