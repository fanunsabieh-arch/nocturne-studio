import React, { useState } from 'react';
import {
  Check,
  Cloud,
  CloudOff,
  Copy,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Unlink,
  X,
} from 'lucide-react';
import type { SyncStatus } from '../../lib/sync/cloudSync';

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

  const isConnected = Boolean(passcode) && status !== 'disconnected';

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
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      onToast('已复制手机一键配对链接（发送到 iPhone Safari 打开即可自动同步）');
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedLink(true);
      onToast('已复制手机一键配对链接');
      window.setTimeout(() => setCopiedLink(false), 1800);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-[#181B24] border border-[#2F3547] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#262A36] flex items-center justify-between">
          <div className="flex items-center gap-2">
            {isConnected ? (
              <Cloud className="w-4 h-4 text-[#4ADE80]" />
            ) : (
              <CloudOff className="w-4 h-4 text-[#8C95A8]" />
            )}
            <h2 className="text-sm font-semibold text-[#F1F3F9]">
              Cloudflare 云同步（电脑 ↔ 手机）
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-[#7B8396] hover:text-white hover:bg-[#262B3A]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-xl bg-[#12141B] border border-[#252A38] p-3.5 text-xs text-[#9CA3B5] leading-relaxed space-y-1.5">
            <div className="flex items-center gap-1.5 text-[#D5D9E4] font-medium">
              <ShieldCheck className="w-3.5 h-3.5 text-[#7C8CF8]" />
              <span>Local-First + 私人 D1 云同步</span>
            </div>
            <p>
              所有编辑优先存本地（断网/飞行模式照常写词），联网后自动将歌曲、手改锁定读音、和弦、灵感碎片箱与段落哼唱录音双向同步到你的私人 Cloudflare D1 数据库。
            </p>
          </div>

          {isConnected ? (
            <div className="space-y-3">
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
                  复制下方配对链接发到 iPhone Safari 打开，会自动写入同步口令并拉取全部工程（口令仅存于 URL 锚点 `#` 后，不会经过服务器日志），打开后直接点「添加到主屏幕」即可。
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
                  onClick={() => void onDisconnect()}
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
                  输入个人同步口令（Passcode）
                </label>
                <input
                  autoFocus
                  type="password"
                  value={inputCode}
                  onChange={(e) => setInputCode(e.target.value)}
                  placeholder="粘贴你的私人同步口令..."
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
                  onClick={onClose}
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
        </div>
      </div>
    </div>
  );
};
