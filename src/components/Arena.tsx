import React, { useState, useEffect, useRef } from 'react';
import { socket, RoomState, RoomHistoryEntry, AttackBubbleState, BattleStreamSegment } from '../App';
import { Send, Skull, ShieldAlert, Zap } from 'lucide-react';
import Markdown from 'react-markdown';

const STRAY_TABLE_BLOCK = /(?:^|\n)(\|.+\|\n(?:\|[:\- ]+\|\n)?(?:\|.+\|\n?)*)/g;
const STRAY_RESOLVER_BLOCK = /(?:^|\n)\[\{[^\n]*render_type[^\n]*submit_battle_result[^\n]*\}\](?=\n|$)/gi;
const STRAY_RESULTING_LINES = /(?:^|\n)Resulting (?:HP|stats?)[^\n]*(?=\n|$)/gi;
const STRAY_HPCHANGE_JSON = /(?:^|\n)\s*(?:\{[\s\S]*?"hpChanges"[\s\S]*?\}|\[[\s\S]*?"hpChanges"[\s\S]*?\])\s*(?=\n|$)/gi;
const STRAY_DETAILS_TAGS = /<\/?details>|<\/?summary>/gi;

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
      .replace(STRAY_DETAILS_TAGS, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  );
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
      ? entry.segments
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

function ThoughtPlainBubble({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <div className="flex justify-start">
      <div className="max-w-[92%] rounded-3xl rounded-bl-none border border-gray-200 bg-gray-50 px-4 py-3 shadow-sm">
        <div className="text-sm text-black whitespace-pre-wrap font-normal leading-relaxed">{text}</div>
      </div>
    </div>
  );
}

function BattleLogMarkdownBubble({ text }: { text: string }) {
  const visible = sanitizeBattleLog(text);
  if (!visible) return null;
  return (
    <div className="rounded-3xl border-2 border-duo-gray bg-white p-5 shadow-sm">
      <div className="markdown-body">
        {renderMarkdown(visible)}
      </div>
    </div>
  );
}

function ResolutionSegments({
  segments,
  isStreaming,
}: {
  segments: BattleStreamSegment[];
  isStreaming?: boolean;
}) {
  if (!segments.length) return null;
  return (
    <div className={`space-y-3 ${isStreaming ? 'opacity-95' : ''}`}>
      {segments.map((seg, idx) =>
        seg.kind === 'thoughts' ? (
          <ThoughtPlainBubble key={`t-${idx}`} text={seg.text} />
        ) : (
          <BattleLogMarkdownBubble key={`b-${idx}`} text={seg.text} />
        ),
      )}
    </div>
  );
}

export default function ArenaScreen({ room, onLeave }: { room: RoomState, onLeave: () => void }) {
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
  const getAttackKey = (attackerId: string, defenderId?: string | null) => `${room.turnId}:${attackerId}:${defenderId || 'none'}`;
  const toBubbleEntry = (entry: { id: string; name: string; action?: string; targetId?: string | null }): AttackBubbleState => ({
    id: entry.id,
    name: entry.name,
    action: entry.action,
    targetId: entry.targetId || null,
    attackKey: getAttackKey(entry.id, entry.targetId || null),
  });
  const pendingAttacks = Object.values(room.players)
    .filter((player) => !player.isDead && player.action)
    .map((player) => toBubbleEntry(player));
  const defenseConversationBubbles = Object.values(room.players)
    .filter((player) => player.defenseHistory)
    .map((player) => ({
      id: player.id,
      name: player.name,
      text: player.defenseHistory || '',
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
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [historyEntries, streamSig, visiblePendingAttacks.length]);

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
      socket.emit('requestTurnResolution');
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
        {defenseConversationBubbles.map((entry) => (
          <div key={`defense-${entry.id}`} className="flex justify-start">
            <div className="max-w-[92%] rounded-3xl rounded-bl-none border-2 border-duo-gray bg-white px-4 py-3 shadow-sm">
              <div className="text-[10px] font-black uppercase tracking-widest text-cyan-600">@{entry.name} defense convo</div>
              <div className="mt-2 markdown-body text-sm text-duo-text">
                <Markdown>{entry.text}</Markdown>
              </div>
            </div>
          </div>
        ))}

        {historyEntries.map((entry, i) => {
          const live =
            entry.type === 'stream'
            && streamingEntry?.bubble?.attackKey
            && entry.bubble?.attackKey === streamingEntry.bubble.attackKey;
          const segments = live && streamingEntry ? streamingEntry.segments : entry.segments || [];

          return (
          <React.Fragment key={entry.bubble?.attackKey || `history-${i}`}>
            {entry.bubble && (
              <PendingAttackBubbleList entries={[entry.bubble]} />
            )}
            {entry.type === 'stream' ? (
              <div className="rounded-3xl border-2 border-duo-gray bg-white p-5 shadow-sm space-y-3">
                <div className="animate-pulse flex items-center gap-2 text-cyan-600 font-bold text-sm">
                  <Zap className="w-4 h-4" /> Judge is calculating severity...
                </div>
                {segments.length > 0 && (
                  <div className="border-t border-cyan-100 pt-3">
                    <ResolutionSegments segments={segments} isStreaming />
                  </div>
                )}
              </div>
            ) : (
              <ResolutionSegments segments={segments} />
            )}
          </React.Fragment>
        )})}
        {historyEntries.length === 0 && visiblePendingAttacks.length === 0 && !streamingEntry && (
          <div className="h-full flex flex-col items-center justify-center text-duo-gray-dark opacity-50 space-y-3">
            <ShieldAlert className="w-12 h-12" />
            <p className="font-bold">Select a target to inject your prompt.</p>
          </div>
        )}

        {visiblePendingAttacks.length > 0 && <PendingAttackBubbleList entries={visiblePendingAttacks} />}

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
