"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Check,
  ChevronLeft,
  Copy,
  KeyRound,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { ApiToken } from "@/lib/types";

/**
 * 連携トークンの管理画面。
 *
 * チャット(Claude)から食事を直接記録するための鍵をここで作る。
 *
 * ■ この鍵でできること
 *   食事記録を追加・閲覧・修正・削除することだけ。
 *   体重やトレーニングの記録には一切触れない
 *   (meal_logs だけを触る 4 つの DB 関数しか通らない)。
 *   消すのは 1 件ずつで、まとめ消しの口は作っていない。
 *
 * ■ 鍵そのものはどこにも保存しない
 *   作るときにブラウザの中で乱数から組み立て、
 *   DB には「照合用のハッシュ」だけを送る。
 *   なので、作った直後の 1 回しか本体は表示できない。
 *   なくしたら、消してもう一度作ればよい。
 */

/** 新しいトークンを作る(推測されないよう 24 バイトの乱数から) */
function newToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  const body = btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `gb_${body}`;
}

/** DB に送る照合用のハッシュ(本体は送らない) */
async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function formatWhen(value: string | null): string {
  if (!value) return "まだ使われていません";
  const d = new Date(value);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${String(
    d.getHours(),
  ).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export default function MealLinkPage() {
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 作った直後の 1 回だけ表示する本体 */
  const [fresh, setFresh] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data, error: loadError } = await supabase
      .from("api_tokens")
      .select("id, name, created_at, last_used_at")
      .order("created_at", { ascending: false });
    if (loadError) {
      setError(`読み込みに失敗しました: ${loadError.message}`);
    } else {
      setTokens((data ?? []) as ApiToken[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    (async () => {
      await load();
    })();
  }, [load]);

  const create = async () => {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("ログイン状態を確認できませんでした。");

      const token = newToken();
      const { error: insertError } = await supabase.from("api_tokens").insert({
        user_id: user.id,
        name: "チャット連携",
        token_hash: await hashToken(token),
      });
      if (insertError) throw new Error(insertError.message);

      setFresh(token);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "作成に失敗しました。");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (
      !confirm(
        "このトークンを無効にします。チャットからの記録ができなくなります。よろしいですか?",
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    const supabase = createClient();
    const { error: deleteError } = await supabase
      .from("api_tokens")
      .delete()
      .eq("id", id);
    if (deleteError) {
      setError(`無効にできませんでした: ${deleteError.message}`);
    } else {
      setFresh(null);
      await load();
    }
    setBusy(false);
  };

  const copy = async () => {
    if (!fresh) return;
    try {
      await navigator.clipboard.writeText(fresh);
      setCopied(true);
    } catch {
      setError("コピーできませんでした。長押しして選択してください。");
    }
  };

  return (
    <main className="p-4">
      <div className="mb-4 flex items-center gap-2">
        <Link
          href="/meals"
          aria-label="食事記録に戻る"
          className="rounded-lg p-1 active:bg-gray-100"
        >
          <ChevronLeft aria-hidden size={22} />
        </Link>
        <h1 className="flex items-center gap-2 text-xl font-bold">
          <KeyRound aria-hidden size={20} strokeWidth={2} />
          チャット連携
        </h1>
      </div>

      <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50 p-3">
        <p className="mb-2 flex items-start gap-1.5 text-xs leading-relaxed text-blue-900">
          <ShieldCheck aria-hidden size={14} className="mt-0.5 shrink-0" />
          <span>
            ここで作る鍵を Claude に渡すと、チャットで伝えた食事が
            そのまま記録に入ります。リンクを開く必要はありません。
          </span>
        </p>
        <p className="mb-2 text-xs leading-relaxed text-blue-900">
          この鍵で触れるのは<strong>食事記録だけ</strong>です(追加・閲覧・修正・削除)。
          体重やトレーニングの記録は見ることも変えることもできません。
          消せるのは 1 件ずつで、まとめ消しはできません。
        </p>
        <p className="text-xs leading-relaxed text-blue-900">
          心配になったら下の「無効にする」を押せば、その場で使えなくなります。
        </p>
      </div>

      {error && (
        <p className="mb-3 rounded-lg bg-red-50 p-2 text-xs text-red-700">
          {error}
        </p>
      )}

      {fresh && (
        <div className="mb-4 rounded-xl border-2 border-amber-300 bg-amber-50 p-3">
          <p className="mb-2 text-xs font-semibold text-amber-900">
            この鍵が表示されるのは今回だけです。コピーして Claude に渡してください。
          </p>
          <code className="mb-2 block overflow-x-auto rounded-lg bg-white p-2 text-xs select-all">
            {fresh}
          </code>
          <button
            type="button"
            onClick={copy}
            className="flex w-full items-center justify-center gap-1 rounded-lg bg-amber-600 py-2 text-sm font-semibold text-white active:opacity-80"
          >
            {copied ? (
              <>
                <Check aria-hidden size={16} />
                コピーしました
              </>
            ) : (
              <>
                <Copy aria-hidden size={16} />
                コピーする
              </>
            )}
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={create}
        disabled={busy}
        className="mb-4 flex w-full items-center justify-center gap-1 rounded-lg bg-blue-600 py-3 text-sm font-semibold text-white active:opacity-80 disabled:opacity-50"
      >
        <Plus aria-hidden size={16} />
        新しい鍵を作る
      </button>

      <h2 className="mb-2 text-xs font-semibold text-gray-500">
        作ってある鍵({tokens.length})
      </h2>

      {loading ? (
        <p className="text-sm text-gray-500">読み込み中...</p>
      ) : tokens.length === 0 ? (
        <p className="rounded-lg bg-gray-50 py-4 text-center text-xs text-gray-500">
          まだありません。上のボタンから作ってください。
        </p>
      ) : (
        <ul className="space-y-2">
          {tokens.map((token) => (
            <li
              key={token.id}
              className="flex items-center gap-2 rounded-xl bg-white p-3 shadow-sm"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{token.name}</p>
                <p className="text-xs text-gray-500">
                  最後に使用: {formatWhen(token.last_used_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => remove(token.id)}
                disabled={busy}
                aria-label={`${token.name}を無効にする`}
                className="flex shrink-0 items-center gap-1 rounded-lg border border-red-200 px-2 py-2 text-xs font-semibold text-red-600 active:bg-red-50 disabled:opacity-50"
              >
                <Trash2 aria-hidden size={14} />
                無効にする
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
