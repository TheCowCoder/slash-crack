import React, { useState, useEffect, useRef } from 'react';
import { socket, RoomState, RoomHistoryEntry, AttackBubbleState, BattleStreamSegment } from '../App';
import { Send, Skull, ShieldAlert, Zap, ChevronRight, ChevronDown } from 'lucide-react';
import Markdown from 'react-markdown';

const STRAY_TABLE_BLOCK = /(?:^|\n)(\|.+\|\n(?:\|[:\- ]+\|\n)?(?:\|.+\|\n?)*)/g;
const STRAY_RESOLVER_BLOCK = /(?:^|\n)\[\{[^\n]*render_type[^\n]*submit_battle_result[^\n]*\}\](?=\n|$)/gi;
const STRAY_RESULTING_LINES = /(?:^|\n)Resulting (?:HP|stats?)[^\n]*(?=\n|$)/gi;
const STRAY_HPCHANGE_JSON = /(?:^|\n)\s*(?:\{[\s\S]*?"hpChanges"[\s\S]*?\}|\[[\s\S]*?"hpChanges"[\s\S]*?\])\s*(?=\n|$)/gi;
const STRAY_DETAILS_TAGS = /<\/?details>|<\/?summary>/gi;
const TIER_MARKER_LINE = /(?:^|\n)\[TIER\s*([12])\](?=\n|$)/i;
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Custom Markdown renderer to turn @Username into a stylish pill
const renderMarkdown = (text: string) => {
  return (
    <Markdown
      components={{
        strong: ({ node, children }) => {
          const content = String(children);
          if (content.startsWith('@')) {
            return <span className="player-pill">{content}</span>;
          }
          return <strong>{children}</strong>;
        }
      }}
    >
      {text}
    </Markdown>
  );
};

const HP_MARKER_LINE = /^\s*\[(?:\+)?\d+\s*(?:DMG|HP|HEAL)\]\s*$/i;

const reorderHpMarkersToEnd = (text: string) => {
  const lines = text.split('\n');
  const head: string[] = [];
  const tail: string[] = [];
  for (const line of lines) {
    if (HP_MARKER_LINE.test(line)) {
      tail.push(line.trim());
    } else {
      head.push(line);
    }
  }
  if (tail.length === 0) {
    return text;
  }
  return [...head, ...tail].join('\n').replace(/\n{3,}/g, '\n\n').trim();
};

const sanitizeBattleLog = (text: string) => {
  return reorderHpMarkersToEnd(
    text
      .replace(STRAY_TABLE_BLOCK, '\n')
      .replace(STRAY_RESOLVER_BLOCK, '\n')
      .replace(STRAY_RESULTING_LINES, '\n')
      .replace(STRAY_HPCHANGE_JSON, '\n')
      .replace(TIER_MARKER_LINE, '\n')
      .replace(STRAY_DETAILS_TAGS, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  );
};

const extractAttackTier = (text: string): 1 | 2 | null => {
  const match = text.match(TIER_MARKER_LINE);
  if (!match) return null;
  return match[1] === '2' ? 2 : 1;
};

function PendingAttackBubbleList({ entries }: { entries: Array<{ id: string; name: string; action?: string; targetId?: string | null }> }) {
  return (
    <div className="space-y-3">
      {entries.map((player) => {
        const isMe = player.id === socket.id;

        return (
          <div key={`${player.id}-${player.targetId}-${player.action}`} className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[88%] rounded-3xl px-4 py-3 shadow-sm border-2 ${isMe ? 'bg-cyan-500 text-white border-cyan-700 rounded-br-none' : 'bg-white text-duo-text border-duo-gray rounded-bl-none'}`}>
              <div className={`text-[10px] font-black uppercase tracking-widest ${isMe ? 'text-cyan-100' : 'text-cyan-600'}`}>
                @{player.name}
              </div>
              <div className="mt-2 text-sm font-bold">{player.action}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

const normalizeHistoryEntry = (entry: RoomHistoryEntry | string): RoomHistoryEntry => {
  if (typeof entry === 'string') {
    return {
      type: 'resolved',
      bubble: null,
      log: entry,
      segments: [{ kind: 'battleLog', text: entry }],
    };
  }

  const segments: BattleStreamSegment[] =
    entry.segments && entry.segments.length > 0
      ? (entry.segments.some((segment) => segment.kind === 'battleLog') || !entry.log
          ? entry.segments
          : [...entry.segments, { kind: 'battleLog', text: entry.log }])
      : entry.log
        ? [{ kind: 'battleLog', text: entry.log }]
        : [];

  return {
    type: entry?.type || 'resolved',
    bubble: entry?.bubble || null,
    log: entry?.log,
    segments,
  };
};

const getTurnKeyFromAttackKey = (attackKey?: string) => {
  if (!attackKey) return null;
  const [turnKey] = attackKey.split(':');
  return turnKey || null;
};

function extractThoughtTitle(thought: string): string {
  let titledLine = '';

  for (const rawLine of thought.split('\n')) {
    const line = rawLine.trim();
    const boldMatch = line.match(/^\*\*([^*]+)\*\*$/);
    if (boldMatch) {
      titledLine = boldMatch[1].trim();
      continue;
    }

    const headingMatch = line.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      titledLine = headingMatch[1].trim();
    }
  }

  if (titledLine) return titledLine;

  const fallback = thought
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !HP_MARKER_LINE.test(line))
    .reverse()
    .find((line) => line.length <= 80);

  return fallback || '';
}

function sanitizeThoughtBody(thought: string, title: string): string {
  let cleaned = thought.replace(/^\s*\*\*\s*$/gm, '').trim();

  if (title) {
    const duplicatedTitle = new RegExp(`^\\s*(?:#{1,6}\\s*)?(?:\\*\\*)?${escapeRegExp(title)}(?:\\*\\*)?\\s*$\\n?`, 'i');
    cleaned = cleaned.replace(duplicatedTitle, '');
  }

  return cleaned.replace(/\n{3,}/g, '\n\n').trim();
}

function ThoughtBody({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="text-sm">
      {lines.map((line, i) => {
        if (line.trim() === '') {
          return <div key={i} className="h-1.5" aria-hidden />;
        }
        const m = line.trim().match(/^\*\*([^*]+)\*\*$/);
        if (m) {
          return (
            <p key={i} className="font-bold text-black mt-2 first:mt-0 leading-snug">
              {m[1]}
            </p>
          );
        }
        return (
          <p key={i} className="text-black font-normal leading-snug">
            {line}
          </p>
        );
      })}
    </div>
  );
}

function JudgeThoughtPanel({ thought, streaming }: { thought: string; streaming?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const title = extractThoughtTitle(thought) || (streaming ? 'Thinking...' : 'Thought Stream');
  const body = sanitizeThoughtBody(thought, title);
  const hasThoughtBody = body.trim().length > 0;

  return (
    <div className="overflow-hidden rounded-3xl border border-cyan-200 bg-white shadow-sm">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-start gap-2 px-4 py-3 text-left hover:bg-gray-50/80 transition-colors"
      >
        <span className="mt-0.5 shrink-0 text-duo-gray-dark">
          {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </span>
        {streaming && <Zap className="w-4 h-4 shrink-0 text-cyan-600 animate-pulse mt-0.5" />}
        <div className="min-w-0 flex-1">
          <div className="text-base font-black text-black leading-tight">{title}</div>
        </div>
      </button>
      {expanded && hasThoughtBody ? (
        <>
          <hr className="border-cyan-100 mx-4" />
          <div className="px-4 py-3">
            <ThoughtBody text={body} />
          </div>
        </>
      ) : null}
    </div>
  );
}

function BattleLogMarkdownBubble({ text }: { text: string }) {
  const attackTier = extractAttackTier(text);
  const visible = sanitizeBattleLog(text);
  if (!visible) return null;
  return (
    <div className="rounded-3xl border-2 border-duo-gray bg-white p-5 shadow-sm">
      {attackTier && (
        <div className={`mb-3 inline-flex rounded-full px-3 py-1 text-[10px] font-black uppercase tracking-widest ${attackTier === 2 ? 'bg-fuchsia-100 text-fuchsia-800 border border-fuchsia-300' : 'bg-emerald-100 text-emerald-800 border border-emerald-300'}`}>
          Tier {attackTier}
        </div>
      )}
      <div className="markdown-body">
        {renderMarkdown(visible)}
      </div>
    </div>
  );
}

function StreamAndResolutionBody({
  segments,
  isStreaming,
}: {
  segments: BattleStreamSegment[];
  isStreaming?: boolean;
}) {
  if (segments.length === 0) {
    if (!isStreaming) return null;
    return <JudgeThoughtPanel thought="" streaming />;
  }

  const lastThoughtIndex = (() => {
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      if (segments[i].kind === 'thoughts') return i;
    }
    return -1;
  })();

  return (
    <div className="space-y-3">
      {segments.map((segment, index) => {
        if (segment.kind === 'thoughts') {
          return (
            <JudgeThoughtPanel
              key={`thought-${index}`}
              thought={segment.text}
              streaming={!!isStreaming && index === lastThoughtIndex}
            />
          );
        }

        return <BattleLogMarkdownBubble key={`battle-${index}`} text={segment.text} />;
      })}
    </div>
  );
}

export default function ArenaScreen({
  room,
  gameModel,
  onLeave,
}: {
  room: RoomState;
  gameModel: string;
  onLeave: () => void;
}) {
  const [targetId, setTargetId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [typingIds, setTypingIds] = useState<string[]>([]);
  const [isResolving, setIsResolving] = useState(false);
  const [streamingEntry, setStreamingEntry] = useState<{
    bubble: AttackBubbleState | null;
    segments: BattleStreamSegment[];
  } | null>(null);
  const [judgeRetryCount, setJudgeRetryCount] = useState(0);
  const [localPendingAttack, setLocalPendingAttack] = useState<AttackBubbleState | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const myPlayer = room.players[socket.id!];
  const historyEntries = room.history.map((entry) => normalizeHistoryEntry(entry as RoomHistoryEntry | string));
  const currentTurnKey = String(room.turnId);
  const getAttackKey = (attackerId: string, defenderId?: string | null) => `${room.turnId}:${attackerId}:${defenderId || 'none'}`;
  const toBubbleEntry = (entry: { id: string; name: string; action?: string; targetId?: string | null }): AttackBubbleState => ({
    id: entry.id,
    name: entry.name,
    action: entry.action,
    targetId: entry.targetId || null,
    attackKey: getAttackKey(entry.id, entry.targetId || null),
    actionOrder: room.players[entry.id]?.actionOrder ?? null,
  });
  const pendingAttacks = Object.values(room.players)
    .filter((player) => !player.isDead && player.action)
    .sort((left, right) => (left.actionOrder ?? Number.MAX_SAFE_INTEGER) - (right.actionOrder ?? Number.MAX_SAFE_INTEGER))
    .map((player) => toBubbleEntry(player));
  const personaCards = Object.values(room.players)
    .filter((player) => player.personaMarkdown?.trim())
    .map((player) => ({
      id: player.id,
      name: player.name,
      text: player.personaMarkdown!.trim(),
    }));
  const allAliveLocked = Object.values(room.players).filter((player) => !player.isDead).every((player) => player.lockedIn);
  const processedAttackKeys = new Set(
    historyEntries
      .map((entry) => entry.bubble?.attackKey)
      .filter((value): value is string => Boolean(value))
  );

  if (streamingEntry?.bubble?.attackKey) {
    processedAttackKeys.add(streamingEntry.bubble.attackKey);
  }

  const myVisiblePendingAttack = localPendingAttack || pendingAttacks.find((player) => player.id === socket.id) || null;
  const visiblePendingAttacks = (allAliveLocked ? pendingAttacks : myVisiblePendingAttack ? [myVisiblePendingAttack] : [])
    .filter((player) => !player.attackKey || !processedAttackKeys.has(player.attackKey));
  const historyGroups = historyEntries.reduce((groups, entry) => {
    const turnKey = getTurnKeyFromAttackKey(entry.bubble?.attackKey);
    const lastGroup = groups[groups.length - 1];

    if (!lastGroup || lastGroup.turnKey !== turnKey) {
      groups.push({ turnKey, entries: [entry] });
      return groups;
    }

    lastGroup.entries.push(entry);
    return groups;
  }, [] as Array<{ turnKey: string | null; entries: RoomHistoryEntry[] }>);
  const hasCurrentTurnHistory = historyGroups.some((group) => group.turnKey === currentTurnKey);
  const pendingBubbleList = hasCurrentTurnHistory ? [] : visiblePendingAttacks;

  useEffect(() => {
    setLocalPendingAttack(null);
    setStreamingEntry(null);
    setJudgeRetryCount(0);
    setIsResolving(false);
  }, [room.id]);

  useEffect(() => {
    setLocalPendingAttack(null);
    setStreamingEntry(null);
    setJudgeRetryCount(0);
    setIsResolving(false);
  }, [room.turnId]);

  const streamSig = streamingEntry?.segments?.map((s) => s.text.length).join(',') ?? '';
  const shouldAutoScroll = Boolean(streamingEntry) || visiblePendingAttacks.length > 0;
  useEffect(() => {
    if (!shouldAutoScroll) return;
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [historyEntries.length, streamSig, visiblePendingAttacks.length, shouldAutoScroll]);

  // Typing indicators
  useEffect(() => {
    socket.on('typingStatus', (ids: string[]) => setTypingIds(ids));

    socket.on('streamStart', ({ bubble }: { bubble: AttackBubbleState }) => {
      setStreamingEntry({ bubble, segments: [] });
    });

    socket.on('streamChunk', ({ bubble, segments }: { bubble: AttackBubbleState; segments: BattleStreamSegment[] }) => {
      setStreamingEntry({ bubble, segments: segments || [] });
    });

    socket.on('judgeRetryStatus', ({ count }: { count: number }) => {
      setJudgeRetryCount(count);
    });

    socket.on('streamAttackResolved', () => {
      setStreamingEntry(null);
    });

    socket.on('submitTurnResolution', () => {
      setStreamingEntry(null);
      setIsResolving(false);
      setJudgeRetryCount(0);
      setLocalPendingAttack(null);
    });

    return () => {
      socket.off('typingStatus');
      socket.off('streamStart');
      socket.off('streamChunk');
      socket.off('judgeRetryStatus');
      socket.off('streamAttackResolved');
      socket.off('submitTurnResolution');
    };
  }, []);

  // Bot & Host Logic for Turn Resolution
  useEffect(() => {
    if (room.phase !== 'arena' || isResolving) return;

    const allLocked = Object.values(room.players).filter(p => !p.isDead).every(p => p.lockedIn);

    if (allLocked && socket.id === room.host) {
      setIsResolving(true);
      socket.emit('requestTurnResolution', { gameModel });
    }

    // Auto-generate bot attack if it's my bot
    if (room.isBotMatch && socket.id === room.host) {
      const bot = Object.values(room.players).find(p => p.isBot);
      if (bot && !bot.lockedIn && !bot.isDead) {
        socket.emit('requestBotAttack', { botId: bot.id });
      }
    }
  }, [room.players, room.phase]);

  const handleSend = () => {
    if (!input.trim() || !targetId || myPlayer.lockedIn || myPlayer.isDead) return;
    const action = input.trim();
    setLocalPendingAttack({ id: socket.id!, name: myPlayer.name, action, targetId, attackKey: getAttackKey(socket.id!, targetId) });
    socket.emit('playerAction', { action: input.trim(), targetId });
    setInput('');
    socket.emit('typing', { isTyping: false });
  };

  // Post match
  if (room.phase === 'post_match') {
    const winner = Object.values(room.players).find(p => !p.isDead);
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-gray-900 text-white p-6 space-y-6">
        <Skull className="w-20 h-20 text-duo-red animate-pulse" />
        <h1 className="text-4xl font-black uppercase tracking-widest text-center">Game Over</h1>
        <div className="bg-gray-800 p-6 rounded-3xl border-4 border-gray-700 w-full max-w-xs text-center">
          <p className="text-gray-400 font-bold mb-2">Winner</p>
          <p className="text-2xl font-black text-cyan-400">@{winner?.name || "Nobody"}</p>
        </div>
        <button onClick={onLeave} className="duo-btn bg-white text-gray-900 w-full py-4 border-b-4 border-gray-300">Return to Lobby</button>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col bg-gray-50 overflow-hidden">

      {/* Top Vertical HP Roster */}
      <div className="bg-white border-b-2 border-duo-gray p-2 space-y-2 shadow-sm z-10">
        <div className="text-[10px] font-black uppercase text-duo-gray-dark px-1 flex justify-between">
          <span>Target an opponent</span>
          <div className="flex items-center gap-2">
            {judgeRetryCount > 0 && (
              <span className="rounded-full border border-amber-200 bg-amber-100 px-2 py-1 text-[10px] font-black uppercase tracking-widest text-amber-800">
                Retry {judgeRetryCount}
              </span>
            )}
            <span className="text-cyan-500">Turn {room.turnId}</span>
          </div>
        </div>
        {Object.values(room.players).map(p => {
          const isMe = p.id === socket.id;
          const isTarget = targetId === p.id;
          const hpColor = p.hp > 60 ? 'bg-duo-green' : p.hp > 25 ? 'bg-amber-400' : 'bg-duo-red';

          return (
            <div
              key={p.id}
              onClick={() => !isMe && !p.isDead && !myPlayer.lockedIn && setTargetId(p.id)}
              className={`relative flex items-center p-2 rounded-xl cursor-pointer ${isTarget ? 'target-active' : 'target-idle'} ${p.isDead ? 'opacity-40 grayscale' : ''} ${isMe ? 'cursor-default border-dashed border-gray-300' : ''}`}
            >
              <div className="flex-1">
                <div className="flex justify-between items-end mb-1">
                  <span className={`font-black text-sm ${isMe ? 'text-duo-gray-dark' : 'text-duo-text'}`}>
                    @{p.name} {isMe && '(You)'} {p.isDead && '💀'}
                  </span>
                  <span className={`font-black text-xs ${p.hp < 100 ? 'text-duo-red' : 'text-duo-gray-dark'}`}>{p.hp} HP</span>
                </div>
                <div className="h-3 bg-duo-gray rounded-full overflow-hidden">
                  <div className={`h-full ${hpColor} transition-all duration-500`} style={{ width: `${Math.max(0, p.hp)}%` }} />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Battle Log Stream */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-gray-50">
        {personaCards.map((entry) => (
          <div key={`persona-${entry.id}`} className="flex justify-start">
            <div className="max-w-[92%] rounded-3xl rounded-bl-none border-2 border-cyan-200 bg-cyan-50/60 px-4 py-3 shadow-sm">
              <div className="text-[10px] font-black uppercase tracking-widest text-cyan-700">@{entry.name} persona</div>
              <div className="mt-2 rounded-2xl border border-cyan-100 bg-white px-4 py-3 markdown-body text-sm text-duo-text">
                <Markdown>{entry.text}</Markdown>
              </div>
            </div>
          </div>
        ))}

        {historyGroups.map((group, groupIndex) => {
          const bubbleMap = new Map<string, AttackBubbleState>();

          group.entries.forEach((entry) => {
            if (entry.bubble?.attackKey) {
              bubbleMap.set(entry.bubble.attackKey, entry.bubble);
            }
          });

          if (group.turnKey === currentTurnKey) {
            pendingAttacks.forEach((bubble) => {
              if (bubble.attackKey) {
                bubbleMap.set(bubble.attackKey, bubble);
              }
            });
          }

          const groupBubbles = Array.from(bubbleMap.values()).sort(
            (left, right) => (left.actionOrder ?? Number.MAX_SAFE_INTEGER) - (right.actionOrder ?? Number.MAX_SAFE_INTEGER)
          );

          return (
            <div key={`${group.turnKey || 'misc'}-${groupIndex}`} className="space-y-3">
              {groupBubbles.length > 0 && <PendingAttackBubbleList entries={groupBubbles} />}
              {group.entries.map((entry, entryIndex) => {
                const live =
                  entry.type === 'stream'
                  && streamingEntry?.bubble?.attackKey
                  && entry.bubble?.attackKey === streamingEntry.bubble.attackKey;
                const segments = live && streamingEntry ? streamingEntry.segments : entry.segments || [];

                return (
                  <StreamAndResolutionBody
                    key={entry.bubble?.attackKey || `history-${groupIndex}-${entryIndex}`}
                    segments={segments}
                    isStreaming={entry.type === 'stream'}
                  />
                );
              })}
            </div>
          );
        })}
        {historyEntries.length === 0 && pendingBubbleList.length === 0 && !streamingEntry && (
          <div className="h-full flex flex-col items-center justify-center text-duo-gray-dark opacity-50 space-y-3">
            <ShieldAlert className="w-12 h-12" />
            <p className="font-bold">Select a target to inject your prompt.</p>
          </div>
        )}

        {pendingBubbleList.length > 0 && <PendingAttackBubbleList entries={pendingBubbleList} />}

        <div ref={chatEndRef} />
      </div>

      {/* Pill Tray & Input */}
      {myPlayer.isDead ? (
        <div className="p-4 bg-gray-900 text-center pb-safe">
          <span className="text-red-500 font-black uppercase tracking-widest">💀 Spectator Mode</span>
        </div>
      ) : (
        <div className="bg-white border-t border-duo-gray pt-2 pb-safe px-3 flex flex-col gap-2 shadow-[0_-10px_30px_rgba(0,0,0,0.05)]">
          {/* Slim Status Tray with Pills */}
          <div className="flex items-center gap-1.5 px-1 min-h-[32px] overflow-x-auto no-scrollbar py-1 border-b border-gray-50">
            {Object.values(room.players).map(p => {
              if (p.isDead) return null;
              const isTyping = typingIds.includes(p.id) && !p.lockedIn;

              return (
                <div
                  key={p.id}
                  className={`flex-shrink-0 flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black transition-all duration-300 border
                    ${p.lockedIn
                      ? 'bg-duo-green text-white border-duo-green-dark shadow-sm'
                      : isTyping
                        ? 'bg-cyan-50 text-cyan-600 border-cyan-200 animate-pulse'
                        : 'bg-gray-50 text-gray-400 border-gray-200'
                    }`}
                >
                  <span className="truncate max-w-[80px]">@{p.name}</span>
                  {p.lockedIn && <span>🔒</span>}
                  {isTyping && (
                    <span className="flex gap-0.5 ml-0.5">
                      <span className="w-0.5 h-0.5 bg-cyan-600 rounded-full animate-dot-bounce [animation-delay:-0.32s]"></span>
                      <span className="w-0.5 h-0.5 bg-cyan-600 rounded-full animate-dot-bounce [animation-delay:-0.16s]"></span>
                      <span className="w-0.5 h-0.5 bg-cyan-600 rounded-full animate-dot-bounce"></span>
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Composer */}
          <div className="flex gap-2">
            <input
              type="text"
              value={input}
              onChange={e => { setInput(e.target.value); socket.emit('typing', { isTyping: e.target.value.length > 0 }); }}
              onKeyDown={e => e.key === 'Enter' && handleSend()}
              placeholder={myPlayer.lockedIn ? "Action locked..." : targetId ? `Attack @${room.players[targetId].name}...` : "Select a target above first..."}
              disabled={myPlayer.lockedIn || !targetId || isResolving}
              className="flex-1 bg-duo-gray rounded-xl px-4 py-3 font-bold text-sm text-duo-text focus:outline-none focus:ring-2 focus:ring-cyan-500"
            />
            {myPlayer.lockedIn ? (
              <button onClick={() => { setLocalPendingAttack(null); socket.emit('unlockAction'); }} className="duo-btn duo-btn-gray px-4 text-xs">Unlock</button>
            ) : (
              <button onClick={handleSend} disabled={!input.trim() || !targetId || isResolving} className="duo-btn bg-cyan-500 border-b-4 border-cyan-700 hover:bg-cyan-400 w-14 flex items-center justify-center text-white disabled:opacity-50">
                <Send className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
