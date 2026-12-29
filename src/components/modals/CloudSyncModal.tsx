import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  Cloud,
  CloudOff,
  Copy,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import type { SyncStatus } from '../../lib/sync/cloudSync';
import {
  buildMuseGuideText,
  createApiToken,
  listApiTokens,
  revokeApiToken,
  type ApiTokenRecord,
  type CreatedApiToken,
} from '../../lib/sync/museApi';

interface CloudSyncModalProps {
  status: SyncStatus;
  passcode: string;
  lastSyncAt: number;
  error: string | null;
  onConnect: (passcode: string) => Promise<boolean>;
  onSyncNow: () => Promise<void>;
  onDisconnect: () => Promise<void>;
  onClose: () => void;
  onToast: (msg: string) => void;
}

function formatSyncTime(ts: number): string {
  if (!ts) return '尚未同步';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

function formatTokenDateTime(ts: number | null): string {
  if (!ts) return '尚未使用';
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return true;
  } catch {
    return false;
  }
}

export const CloudSyncModal: React.FC<CloudSyncModalProps> = ({
  status,
  passcode,
  lastSyncAt,
  error,
  onConnect,
  onSyncNow,
  onDisconnect,
  onClose,
  onToast,
}) => {
  const [inputCode, setInputCode] = useState(passcode);
  const [submitting, setSubmitting] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Muse API Token Management (plaintext kept strictly in volatile React memory, never persisted or logged)
  const [tokens, setTokens] = useState<ApiTokenRecord[]>([]);
  const [tokensLoading, setTokensLoading] = useState(false);
  const [tokensError, setTokensError] = useState<string | null>(null);
  const [tokenLabel, setTokenLabel] = useState('Muse');
  const [tokenBusy, setTokenBusy] = useState<'create' | 'regenerate' | string | null>(null);
  const [revealedToken, setRevealedToken] = useState<CreatedApiToken | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [showMuseGuide, setShowMuseGuide] = useState(false);
  const [copiedGuide, setCopiedGuide] = useState(false);

  const isConnected = Boolean(passcode) && status !== 'disconnected';
  const activeTokens = tokens.filter((t) => !t.isRevoked);

  const refreshTokens = useCallback(async () => {
    if (!passcode.trim()) return;
    setTokensLoading(true);
    setTokensError(null);
    try {
      const list = await listApiTokens(passcode);
      setTokens(list);
    } catch (err) {
      setTokensError(err instanceof Error ? err.message : '获取令牌列表失败');
    } finally {
      setTokensLoading(false);
    }
  }, [passcode]);

  useEffect(() => {
    if (!isConnected) {
      setTokens([]);
      setRevealedToken(null);
      setTokensError(null);
      return;
    }
    void refreshTokens();
  }, [isConnected, refreshTokens]);

  const handleClose = () => {
    setRevealedToken(null);
    onClose();
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputCode.trim()) return;
    setSubmitting(true);
    try {
      const ok = await onConnect(inputCode.trim());
      if (ok) {
        onToast('云同步已连接并完成双向合并');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyPairingLink = async () => {
    if (!passcode) return;
    const url = `${window.location.origin}/#sync=${encodeURIComponent(passcode)}`;
    const ok = await copyTextSafe(url);
    if (ok) {
      setCopiedLink(true);
      onToast('已复制手机一键配对链接（发送到 iPhone Safari 打开即可自动同步）');
      window.setTimeout(() => setCopiedLink(false), 1800);
    } else {
      onToast('复制失败，请手动复制');
    }
  };

  const handleCreateToken = async () => {
    setTokenBusy('create');
    setTokensError(null);
    setCopiedToken(false);
    try {
      const created = await createApiToken(passcode, tokenLabel.trim() || 'Muse', false);
      setRevealedToken(created);
      await refreshTokens();
      onToast('已生成 Muse API 令牌，请立即复制保存');
    } catch (err) {
      setTokensError(err instanceof Error ? err.message : '生成令牌失败');
    } finally {
      setTokenBusy(null);
    }
  };

  const handleRegenerateToken = async () => {
    const label = tokenLabel.trim() || activeTokens[0]?.label || 'Muse';
    setTokenBusy('regenerate');
    setTokensError(null);
    setCopiedToken(false);
    try {
      // Atomic server-side rotate: revokes all previous active tokens for this library and issues a fresh one
      const created = await createApiToken(passcode, label, true);
      setRevealedToken(created);
      await refreshTokens();
      onToast('已重新生成令牌并自动吊销旧令牌，请立即复制保存');
    } catch (err) {
      setTokensError(err instanceof Error ? err.message : '重新生成令牌失败');
    } finally {
      setTokenBusy(null);
    }
  };

  const handleRevokeToken = async (tok: ApiTokenRecord) => {
    setTokenBusy(tok.id);
    setTokensError(null);
    try {
      await revokeApiToken(passcode, tok.id);
      if (revealedToken?.id === tok.id) {
        setRevealedToken(null);
      }
      await refreshTokens();
      onToast(`已吊销令牌「${tok.label}」`);
    } catch (err) {
      setTokensError(err instanceof Error ? err.message : '吊销令牌失败');
    } finally {
      setTokenBusy(null);
    }
  };

  const handleCopyRevealedToken = async () => {
    if (!revealedToken) return;
    const ok = await copyTextSafe(revealedToken.token);
    if (ok) {
      setCopiedToken(true);
      onToast('已复制明文令牌，请妥善保管');
      window.setTimeout(() => setCopiedToken(false), 2400);
    } else {
      onToast('复制失败，请长按手动选择复制');
    }
  };

  const handleCopyMuseGuide = async () => {
    const text = buildMuseGuideText(window.location.origin);
    const ok = await copyTextSafe(text);
    if (ok) {
      setCopiedGuide(true);
      onToast('已复制 Muse API 接入说明（不含明文令牌）');
      window.setTimeout(() => setCopiedGuide(false), 2000);
    }
  };

  const handleDisconnectClick = async () => {
    setRevealedToken(null);
    setTokens([]);
    setTokensError(null);
    await onDisconnect();
  };

  return (
    <div
      onClick={handleClose}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[88dvh] flex flex-col rounded-2xl bg-[#181B24] border border-[#2F3547] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#262A36] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            {isConnected ? (
              <Cloud className="w-4 h-4 text-[#4ADE80]" />
            ) : (
              <CloudOff className="w-4 h-4 text-[#8C95A8]" />
            )}
            <h2 className="text-sm font-semibold text-[#F1F3F9]">
              Cloudflare 云同步 & Muse API
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1 rounded-md text-[#7B8396] hover:text-white hover:bg-[#262B3A]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="rounded-xl bg-[#12141B] border border-[#252A38] p-3.5 text-xs text-[#9CA3B5] leading-relaxed space-y-1.5">
            <div className="flex items-center gap-1.5 text-[#D5D9E4] font-medium">
              <ShieldCheck className="w-3.5 h-3.5 text-[#7C8CF8]" />
              <span>Local-First + 私人 D1 云同步</span>
            </div>
            <p>
              所有编辑优先存本地 IndexedDB（断网照常写词），联网后自动按工程版本号双向同步到私人 Cloudflare D1，冲突时由你手动选择保留方案，绝不静默覆盖。
            </p>
          </div>

          {isConnected ? (
            <div className="space-y-3.5">
              {/* Sync Status Row */}
              <div className="flex items-center justify-between rounded-xl bg-[#131722] border border-[#4ADE80]/25 px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      status === 'syncing'
                        ? 'bg-[#E5A952] animate-pulse'
                        : status === 'offline'
                          ? 'bg-[#F59E0B]'
                          : status === 'error'
                            ? 'bg-[#EF4444]'
                            : 'bg-[#4ADE80]'
                    }`}
                  />
                  <span className="text-[#E8EAF0] font-medium">
                    {status === 'syncing'
                      ? '正在同步中...'
                      : status === 'offline'
                        ? '当前离线（恢复联网自动同步）'
                        : status === 'error'
                          ? '同步异常'
                          : '已连接云端'}
                  </span>
                </div>
                <span className="font-mono-num text-[11px] text-[#7B8396]">
                  上次：{formatSyncTime(lastSyncAt)}
                </span>
              </div>

              {/* One-tap Phone Pairing Link */}
              <div className="rounded-xl bg-[#141720] border border-[#282E40] p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[#E8EAF0]">
                  <Link2 className="w-3.5 h-3.5 text-[#E5A952]" />
                  <span>给 iPhone / 另一台设备一键配对</span>
                </div>
                <p className="text-[11px] text-[#7B8396] leading-relaxed">
                  复制下方配对链接发到 iPhone Safari 打开，会自动写入同步密钥并拉取全部工程（密钥仅存于 URL 锚点 `#` 后，不会经过服务器日志）。
                </p>
                <button
                  type="button"
                  onClick={() => void handleCopyPairingLink()}
                  className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold bg-[#E5A952]/18 hover:bg-[#E5A952]/28 text-[#F3C87D] border border-[#E5A952]/35 transition-colors cursor-pointer"
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#4ADE80]" />
                      <span>已复制一键配对链接</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>复制手机一键配对链接</span>
                    </>
                  )}
                </button>
              </div>

              {error && (
                <div className="text-xs text-[#FCA5A5] bg-[#7F1D1D]/25 border border-[#EF4444]/40 rounded-lg px-3 py-2">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => void handleDisconnectClick()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-[#9CA3B5] hover:text-[#FCA5A5] hover:bg-[#262B3A] transition-colors"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  <span>退出同步（保留本地数据）</span>
                </button>
                <button
                  type="button"
                  disabled={status === 'syncing'}
                  onClick={() => void onSyncNow()}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#7C8CF8] hover:bg-[#6D7EF5] text-[#0D0E12] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {status === 'syncing' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>立即同步</span>
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleConnect(e)} className="space-y-3">
              <div>
                <label className="block text-[11px] font-medium text-[#9CA3B5] mb-1.5">
                  输入个人同步密钥（Sync Key）
                </label>
                <input
                  autoFocus
                  type="password"
                  value={inputCode}
                  onChange={(e) => setInputCode(e.target.value)}
                  placeholder="粘贴你的私人同步密钥..."
                  className="w-full bg-[#0D0E12] border border-[#323848] focus:border-[#7C8CF8] rounded-lg px-3 py-2 text-[16px] sm:text-xs font-mono-num text-[#F1F3F9] placeholder-[#586075] focus:outline-none"
                />
              </div>

              {error && (
                <div className="text-xs text-[#FCA5A5] bg-[#7F1D1D]/25 border border-[#EF4444]/40 rounded-lg px-3 py-2">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-3.5 py-1.5 rounded-lg text-xs text-[#9CA3B5] hover:text-white hover:bg-[#222633]"
                >
                  暂不开启
                </button>
                <button
                  type="submit"
                  disabled={submitting || !inputCode.trim()}
                  className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#7C8CF8] hover:bg-[#6D7EF5] text-[#0D0E12] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {submitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Cloud className="w-3.5 h-3.5" />
                  )}
                  <span>{submitting ? '验证并同步...' : '连接云端同步'}</span>
                </button>
              </div>
            </form>
          )}

          {/* Muse API Section — Always visible; locked with prompt until Cloud Sync is connected */}
          <div
            data-testid="muse-api-section"
            className="rounded-xl bg-[#141720] border border-[#282E40] p-3.5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#E8EAF0]">
                <KeyRound className="w-3.5 h-3.5 text-[#A5B4FC]" />
                <span>Muse API</span>
              </div>
              {isConnected && (
                <button
                  type="button"
                  disabled={tokensLoading}
                  onClick={() => void refreshTokens()}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-[#8C95A8] hover:text-[#E8EAF0] hover:bg-[#222633] disabled:opacity-50 transition-colors"
                >
                  <RefreshCw className={`w-3 h-3 ${tokensLoading ? 'animate-spin' : ''}`} />
                  刷新
                </button>
              )}
            </div>

            {!isConnected ? (
              <div
                data-testid="muse-api-locked-notice"
                className="flex items-start gap-2 rounded-lg border border-dashed border-[#303648] bg-[#101219] px-3 py-2.5 text-[11px] leading-relaxed text-[#8C95A8]"
              >
                <Lock className="w-3.5 h-3.5 text-[#7C8CF8] mt-0.5 shrink-0" />
                <span>
                  未开启云同步：请先在上方填写同步密钥（Sync Key）并连接云同步，开启后即可生成、查看与吊销 Muse 专用令牌（独立于同步密钥，仅存 SHA-256 哈希）。
                </span>
              </div>
            ) : (
              <>
                <p className="text-[11px] leading-relaxed text-[#7B8396]">
                  生成独立于同步密钥的专用令牌（请求头 <code className="text-[#C7D2FE]">x-nocturne-token</code>），仅授权访问当前曲库；服务端仅存 SHA-256 哈希，明文只展示一次，支持随时吊销与乐观锁防覆盖。
                </p>

                {/* Label + Create / Regenerate Controls */}
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    maxLength={64}
                    value={tokenLabel}
                    onChange={(e) => setTokenLabel(e.target.value)}
                    placeholder="令牌标签（如 Muse）"
                    aria-label="令牌标签"
                    className="min-w-[120px] flex-1 rounded-lg border border-[#323848] bg-[#0D0E12] px-2.5 py-1.5 text-[16px] sm:text-xs text-[#F1F3F9] placeholder-[#586075] focus:border-[#7C8CF8] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={tokenBusy !== null}
                    onClick={() => void handleCreateToken()}
                    className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg bg-[#7C8CF8] hover:bg-[#6D7EF5] px-3 text-xs font-semibold text-[#0D0E12] transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {tokenBusy === 'create' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                    生成令牌
                  </button>
                  {activeTokens.length > 0 && (
                    <button
                      type="button"
                      disabled={tokenBusy !== null}
                      onClick={() => void handleRegenerateToken()}
                      title="生成新令牌并自动吊销所有旧的有效令牌"
                      className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg border border-[#343A4A] bg-[#1E222E] hover:bg-[#272C3B] px-2.5 text-xs font-medium text-[#E8EAF0] transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      {tokenBusy === 'regenerate' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCw className="w-3.5 h-3.5" />
                      )}
                      重新生成
                    </button>
                  )}
                </div>

                {/* One-Time Plaintext Token Display */}
                {revealedToken && (
                  <div
                    data-testid="muse-token-reveal"
                    className="space-y-2 rounded-xl border border-[#E5A952]/45 bg-[#E5A952]/10 p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-1.5 text-[11px] font-medium text-[#F3C87D]">
                        <AlertTriangle className="mt-0.5 w-3.5 h-3.5 shrink-0" />
                        <span>只显示这一次，不会存入浏览器本地存储（关闭或刷新后无法再次查看）</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setRevealedToken(null)}
                        aria-label="隐藏明文令牌"
                        className="rounded p-0.5 text-[#F3C87D]/80 hover:text-[#F3C87D]"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <code
                        data-testid="muse-token-plaintext"
                        className="font-mono-num min-w-0 flex-1 overflow-x-auto rounded-lg border border-[#E5A952]/30 bg-[#0D0E12] px-2.5 py-1.5 text-[11px] break-all text-[#F1F3F9] select-all"
                      >
                        {revealedToken.token}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyRevealedToken()}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[#E5A952] hover:bg-[#DCA043] px-3 text-xs font-semibold text-[#0D0E12] transition-colors cursor-pointer"
                      >
                        {copiedToken ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedToken ? '已复制' : '复制'}
                      </button>
                    </div>
                  </div>
                )}

                {tokensError && (
                  <p className="rounded-lg bg-[#7F1D1D]/25 border border-[#EF4444]/35 px-2.5 py-2 text-[11px] leading-relaxed text-[#FCA5A5]">
                    {tokensError}
                  </p>
                )}

                {/* Token List */}
                {tokens.length > 0 ? (
                  <div className="space-y-1.5" data-testid="muse-token-list">
                    {tokens.map((t) => (
                      <div
                        key={t.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[#262B3A] bg-[#181B24] px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-medium text-[#E8EAF0]">
                              {t.label}
                            </span>
                            {t.isRevoked ? (
                              <span className="rounded-full bg-[#262A36] px-1.5 py-0.5 text-[10px] text-[#7B8396]">
                                已吊销
                              </span>
                            ) : (
                              <span className="rounded-full bg-[#4ADE80]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#4ADE80]">
                                有效
                              </span>
                            )}
                          </div>
                          <p className="font-mono-num mt-0.5 text-[10px] text-[#7B8396]">
                            创建 {formatTokenDateTime(t.createdAt)} · 最近使用 {formatTokenDateTime(t.lastUsedAt)}
                          </p>
                        </div>
                        {!t.isRevoked && (
                          <button
                            type="button"
                            disabled={tokenBusy !== null}
                            onClick={() => void handleRevokeToken(t)}
                            data-testid="revoke-token-btn"
                            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[#EF4444]/30 bg-[#EF4444]/10 hover:bg-[#EF4444]/20 px-2 text-[11px] font-medium text-[#FCA5A5] transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            {tokenBusy === t.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Trash2 className="w-3 h-3" />
                            )}
                            吊销
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                ) : !tokensLoading && !tokensError ? (
                  <p className="rounded-lg border border-dashed border-[#2A2F3D] px-3 py-2 text-center text-[11px] text-[#666E82]">
                    暂无 Muse API 令牌，点击上方「生成令牌」即可创建
                  </p>
                ) : null}

                {/* Collapsible Muse API Guide */}
                <div className="border-t border-[#242937] pt-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setShowMuseGuide((v) => !v)}
                      className="flex items-center gap-1.5 text-[11px] font-medium text-[#9CA3B5] hover:text-[#E8EAF0] transition-colors"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-[#7C8CF8]" />
                      <span>Muse API 接口说明 (/api/claude/*)</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${showMuseGuide ? 'rotate-180' : ''}`}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCopyMuseGuide()}
                      className="inline-flex items-center gap-1 rounded-md border border-[#323848] bg-[#1B1F2B] hover:bg-[#252A38] px-2 py-1 text-[11px] text-[#C7D2FE] transition-colors cursor-pointer"
                    >
                      {copiedGuide ? (
                        <Check className="w-3 h-3 text-[#4ADE80]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedGuide ? '已复制说明' : '复制给 Muse'}</span>
                    </button>
                  </div>

                  {showMuseGuide && (
                    <pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-[#262A36] bg-[#0D0E12] p-2.5 text-[10px] font-mono-num text-[#B8C0D2] whitespace-pre-wrap leading-relaxed">
                      {buildMuseGuideText(window.location.origin)}
                    </pre>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
