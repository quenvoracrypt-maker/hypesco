import { BadgeCheck, Crown } from 'lucide-react';
import type { ForumProfileRecord, ForumRoleTitle } from '../forumChat';

interface AuthorIdentityProps {
  name: string;
  profile?: ForumProfileRecord;
  isOwnerSelf?: boolean;
  isAiBot?: boolean;
  compact?: boolean;
}

const ROLE_META: Record<
  Exclude<ForumRoleTitle, 'member'>,
  { label: string; className: string }
> = {
  dev: {
    label: 'DEV',
    className:
      'bg-amber-400/20 text-[#F5C451] border-amber-400/55 shadow-[0_0_10px_rgba(245,196,81,0.18)]',
  },
  creator: {
    label: 'CREATOR',
    className: 'bg-indigo-500/20 text-indigo-300 border-indigo-400/40',
  },
  influencer: {
    label: 'INFLUENCER',
    className: 'bg-sky-500/20 text-sky-300 border-sky-400/40',
  },
  analyst: {
    label: 'PRO ANALIS',
    className: 'bg-emerald-400/15 text-emerald-300 border-emerald-400/35',
  },
};

export function AuthorIdentity({
  name,
  profile,
  isOwnerSelf = false,
  isAiBot = false,
  compact = false,
}: AuthorIdentityProps) {
  if (isAiBot) {
    return (
      <span className="inline-flex items-center gap-1.5 min-w-0">
        <span className="text-xs font-semibold text-emerald-300 truncate">{name}</span>
        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-400/15 text-emerald-300 border border-emerald-400/30 whitespace-nowrap shrink-0">
          BOT AI
        </span>
      </span>
    );
  }

  const effectiveRole: ForumRoleTitle = isOwnerSelf
    ? 'dev'
    : profile?.roleTitle || 'member';
  const isDev = effectiveRole === 'dev';
  const hasBlueCheck = isOwnerSelf || isDev || Boolean(profile?.isVerifiedBadge);
  const roleTag = effectiveRole !== 'member' ? ROLE_META[effectiveRole] : null;

  return (
    <span className="inline-flex items-center gap-1.5 min-w-0 flex-wrap">
      {isDev && (
        <Crown
          size={compact ? 11 : 12}
          className="text-[#F5C451] shrink-0"
          aria-label="Owner & Developer"
        />
      )}
      <span
        className={`truncate ${compact ? 'text-[11px]' : 'text-xs'} ${
          isDev
            ? 'font-bold text-[#F5C451] drop-shadow-[0_0_8px_rgba(245,196,81,0.28)]'
            : 'font-semibold text-white'
        }`}
      >
        {name}
      </span>
      {hasBlueCheck && (
        <span
          title="Akun Terverifikasi (Centang Biru)"
          className="inline-flex items-center shrink-0"
        >
          <BadgeCheck
            size={compact ? 13 : 14}
            className="text-sky-400 fill-sky-500/20"
          />
        </span>
      )}
      {roleTag && (
        <span
          className={`text-[9px] font-mono font-bold tracking-wider px-1.5 py-0.5 rounded border whitespace-nowrap shrink-0 ${roleTag.className}`}
        >
          {roleTag.label}
        </span>
      )}
      {!compact && profile?.badgeNote && (
        <span className="text-[10px] text-slate-400 truncate max-w-[140px]">
          · {profile.badgeNote}
        </span>
      )}
    </span>
  );
}
