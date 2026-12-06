import { state, STORAGE, showToast } from '../config/config.js';
import { queuePanel, miniPlayer } from '../config/dom.js';
import { escapeHTML, saveJSON, getOptimizedArtwork, formatTime } from '../utils/utils.js';
import { renderPlayerBar, refreshPlaybackUI } from './playerBar.js';
import { previousTrack, nextTrack, play, dismissPlayer, playQueueTrack } from './player.js';
import { renderFullscreenPlayer } from './fullscreen.js';
import { openFullscreenPlayer } from '../core/navigationHistory.js';
import { rememberSongs } from '../core/details.js';

let draggedQueueIndex = null;
let touchDragIndex = null;
let touchHoverTarget = null;

export function ensureQueueIds() {
  if (!Array.isArray(state.queue)) return;
  state.queue.forEach((song, idx) => {
    if (song && !song._queueId) {
      song._queueId = `qid_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 8)}`;
    }
  });
}

export function shuffleQueue() {
  if (!state.queue || state.queue.length <= 1) return;
  const curIdx = Math.max(0, state.currentSongIndex || 0);
  const currentSong = state.queue[curIdx];
  const others = state.queue.filter((_, idx) => idx !== curIdx);

  const manualOthers = others.filter((s) => s?._queueSource !== 'autoplay');
  const autoplayOthers = others.filter((s) => s?._queueSource === 'autoplay');

  const shuffleInPlace = (arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };

  shuffleInPlace(manualOthers);
  shuffleInPlace(autoplayOthers);

  state.queue = currentSong
    ? [currentSong, ...manualOthers, ...autoplayOthers]
    : [...manualOthers, ...autoplayOthers];
  state.currentSongIndex = 0;
  saveJSON(STORAGE.QUEUE, state.queue);
  showToast('Queue shuffled');
  renderQueuePanel();
  refreshPlaybackUI();
}

function renderQueueRow(s, idx, isCurrent) {
  const durText = s?.duration || formatTime(s?.durationSec || 0);
  const isVideo = Boolean(s?.isVideo || s?.resultType === 'video');
  const thumbSrc = isVideo
    ? s?.coverUrl || `/assets/pawtify.png`
    : getOptimizedArtwork(s?.coverUrl || '', 120);
  return `
    <div class="queue-item ${isCurrent ? 'queue-item-current active' : ''} ${s?._queueSource === 'autoplay' ? 'queue-item-autoplay' : ''} queue-item-reorderable"
         draggable="true"
         data-queue-id="${escapeHTML(s?._queueId || '')}"
         data-queue-index="${idx}"
         data-queue-source="${escapeHTML(s?._queueSource || 'user')}"
         data-action="play-queue-track"
         type="button"
         role="listitem">
      <span class="material-symbols-rounded queue-drag-handle" aria-hidden="true" title="Drag to reorder">drag_handle</span>
      <img class="queue-item-cover queue-item-thumb ${isVideo ? 'queue-item-thumb-video' : ''}" src="${escapeHTML(thumbSrc)}" alt="" draggable="false" onerror="this.onerror=null;this.src='/assets/pawtify.png'" />
      <div class="queue-item-info">
        <div class="queue-item-title">${escapeHTML(s?.title || 'Unknown Track')}</div>
        <div class="queue-item-artist">
          ${isVideo ? '<span class="queue-video-tag">Video</span>' : ''}
          <span>${escapeHTML(s?.artist || 'Unknown Artist')}</span>
        </div>
      </div>
      <div class="queue-item-meta-right">
        ${
          isCurrent
            ? `
          <div class="animated-equalizer" aria-label="Currently playing" title="Playing">
            <span class="eq-bar eq-bar-1"></span>
            <span class="eq-bar eq-bar-2"></span>
            <span class="eq-bar eq-bar-3"></span>
          </div>
        `
            : `
          <span class="queue-item-duration">${escapeHTML(durText)}</span>
        `
        }
        <button class="song-action-btn song-menu-trigger queue-menu-btn" data-action="open-track-menu" data-song-id="${escapeHTML(s?.id || '')}" data-queue-id="${escapeHTML(s?._queueId || '')}" data-in-queue="true" type="button" aria-label="More options" title="More options">
          <span class="material-symbols-rounded">more_vert</span>
        </button>
      </div>
    </div>
  `;
}

export function renderQueuePanel() {
  if (!queuePanel) return;
  if (!state.queuePanel) {
    queuePanel.classList.remove('active');
    queuePanel.innerHTML = '';
    return;
  }
  ensureQueueIds();
  queuePanel.classList.add('active');
  const queue = state.queue || [];
  const currentIdx =
    typeof state.currentSongIndex === 'number' ? state.currentSongIndex : 0;
  const autoplayOn = state.autoplay !== false;

  // Split queue into primary (history + now playing + user/playlist tracks) vs YouTube Music Autoplay tracks
  let autoplayStartIdx = -1;
  for (let i = currentIdx + 1; i < queue.length; i++) {
    if (queue[i]?._queueSource === 'autoplay') {
      autoplayStartIdx = i;
      break;
    }
  }

  const primaryItems =
    autoplayStartIdx >= 0 ? queue.slice(0, autoplayStartIdx) : queue;
  const autoplayItems =
    autoplayStartIdx >= 0 ? queue.slice(autoplayStartIdx) : [];

  const contextLabel = state.queueContext
    ? `Playing from ${state.queueContext}`
    : `${queue.length} track${queue.length === 1 ? '' : 's'}`;

  const autoplayDividerHTML =
    queue.length > 0
      ? `
      <div class="queue-autoplay-divider">
        <div class="queue-autoplay-header">
          <div class="queue-autoplay-text">
            <span class="queue-autoplay-title">Autoplay</span>
            <span class="queue-autoplay-sub">${
              autoplayOn
                ? 'Similar songs from YouTube Music'
                : 'Add similar songs when your queue ends'
            }</span>
          </div>
          <div class="queue-autoplay-controls">
            ${
              autoplayOn
                ? `<button class="queue-refresh-btn" data-action="refresh-autoplay-queue" type="button" aria-label="Refresh Up Next radio" title="Refresh Up Next radio">
                    <span class="material-symbols-rounded">refresh</span>
                  </button>`
                : ''
            }
            <button class="md3-switch ${autoplayOn ? 'active' : ''}" data-action="toggle-autoplay" type="button" role="switch" aria-checked="${autoplayOn}" aria-label="Toggle YouTube Music Autoplay">
              <span class="md3-switch-thumb"></span>
            </button>
          </div>
        </div>
      </div>
    `
      : '';

  const autoplayLoadingHTML =
    state.autoplayLoading && autoplayItems.length === 0
      ? `
      <div class="queue-autoplay-skeleton">
        ${Array.from({ length: 4 })
          .map(
            () => `
          <div class="queue-skeleton-row">
            <div class="queue-skeleton-thumb"></div>
            <div class="queue-skeleton-lines">
              <div class="queue-skeleton-line wide"></div>
              <div class="queue-skeleton-line narrow"></div>
            </div>
          </div>
        `
          )
          .join('')}
      </div>
    `
      : '';

  queuePanel.innerHTML = `
     <div class="queue-sheet-handle"></div>
     <div class="queue-header queue-sheet-header">
       <div class="queue-sheet-title-wrap">
         <h2 class="queue-sheet-title">Up next</h2>
         <span class="queue-sheet-sub queue-context-sub">${escapeHTML(contextLabel)} • ${queue.length} track${queue.length === 1 ? '' : 's'}</span>
       </div>
       <div class="queue-header-actions">
         <button class="queue-shuffle-pill-btn" data-action="shuffle-queue" type="button" aria-label="Shuffle queue">
           <span class="material-symbols-rounded">shuffle</span>
           <span>Shuffle</span>
         </button>
         ${
           queue.length > 1
             ? `<button class="queue-clear-btn" data-action="clear-queue" type="button" aria-label="Clear queue" title="Clear upcoming queue">
                  <span class="material-symbols-rounded">clear_all</span>
                </button>`
             : ''
         }
         <button class="queue-close-btn" data-action="close-queue" type="button" aria-label="Close queue">
           <span class="material-symbols-rounded">close</span>
         </button>
       </div>
     </div>

     <div class="queue-list" id="queue-list-container">
       ${!queue.length ? '<div class="empty-state"><span class="material-symbols-rounded">queue_music</span><h2>Queue is empty</h2><p>Play a song or video to start a YouTube Music radio queue.</p></div>' : ''}

       <div class="queue-vertical-list" id="queue-reorderable-list">
         ${primaryItems
           .map((s, idx) => renderQueueRow(s, idx, idx === currentIdx))
           .join('')}
         ${autoplayDividerHTML}
         ${autoplayLoadingHTML}
         ${autoplayItems
           .map((s, offset) => {
             const idx = autoplayStartIdx + offset;
             return renderQueueRow(s, idx, idx === currentIdx);
           })
           .join('')}
       </div>
     </div>
   `;

  bindQueueDragAndDrop();
}

function bindQueueDragAndDrop() {
  const container = document.getElementById('queue-reorderable-list');
  if (!container) return;

  const items = container.querySelectorAll('.queue-item-reorderable');

  items.forEach((item) => {
    // Row click event: bound to the entire list item row (text + thumbnail container)
    item.addEventListener('click', (e) => {
      if (
        e.target.closest(
          'button, .song-action-btn, .song-menu-trigger, .queue-menu-btn, .queue-drag-handle'
        )
      ) {
        return;
      }
      const qIdx = parseInt(item.dataset.queueIndex, 10);
      if (!isNaN(qIdx) && state.queue && state.queue[qIdx]) {
        playQueueTrack(qIdx);
      }
    });

    // --- DESKTOP HTML5 DRAG & DROP ---
    item.addEventListener('dragstart', (e) => {
      draggedQueueIndex = parseInt(item.dataset.queueIndex, 10);
      item.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(draggedQueueIndex));
    });

    item.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const rect = item.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (e.clientY < midY) {
        item.classList.add('drag-over-above');
        item.classList.remove('drag-over-below');
      } else {
        item.classList.add('drag-over-below');
        item.classList.remove('drag-over-above');
      }
    });

    item.addEventListener('dragleave', () => {
      item.classList.remove('drag-over-above', 'drag-over-below');
    });

    item.addEventListener('drop', (e) => {
      e.preventDefault();
      item.classList.remove('drag-over-above', 'drag-over-below');
      const fromIdx = draggedQueueIndex;
      let toIdx = parseInt(item.dataset.queueIndex, 10);
      if (isNaN(fromIdx) || isNaN(toIdx) || fromIdx === toIdx) return;

      const rect = item.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (e.clientY >= midY && toIdx > fromIdx) {
        // already after
      } else if (e.clientY < midY && toIdx > fromIdx) {
        toIdx--;
      } else if (e.clientY >= midY && toIdx < fromIdx) {
        toIdx++;
      }

      reorderQueue(fromIdx, toIdx);
    });

    item.addEventListener('dragend', () => {
      item.classList.remove('is-dragging');
      items.forEach((el) =>
        el.classList.remove('drag-over-above', 'drag-over-below', 'is-dragging')
      );
      draggedQueueIndex = null;
    });

    // --- MOBILE TOUCH DRAG & DROP VIA HANDLE ---
    const handle = item.querySelector('.queue-drag-handle');
    if (handle) {
      handle.addEventListener(
        'touchstart',
        () => {
          touchDragIndex = parseInt(item.dataset.queueIndex, 10);
          item.classList.add('is-touch-dragging');
        },
        { passive: true }
      );

      handle.addEventListener(
        'touchmove',
        (e) => {
          if (touchDragIndex === null) return;
          e.preventDefault();
          const touch = e.touches[0];
          const elemBelow = document.elementFromPoint(
            touch.clientX,
            touch.clientY
          );
          const targetItem = elemBelow?.closest('.queue-item-reorderable');

          if (touchHoverTarget && touchHoverTarget !== targetItem) {
            touchHoverTarget.classList.remove(
              'drag-over-above',
              'drag-over-below'
            );
          }

          if (targetItem && targetItem !== item) {
            touchHoverTarget = targetItem;
            const rect = targetItem.getBoundingClientRect();
            const midY = rect.top + rect.height / 2;
            if (touch.clientY < midY) {
              targetItem.classList.add('drag-over-above');
              targetItem.classList.remove('drag-over-below');
            } else {
              targetItem.classList.add('drag-over-below');
              targetItem.classList.remove('drag-over-above');
            }
          }
        },
        { passive: false }
      );

      handle.addEventListener(
        'touchend',
        () => {
          if (touchDragIndex !== null && touchHoverTarget) {
            const targetIdx = parseInt(
              touchHoverTarget.dataset.queueIndex,
              10
            );
            const isBelow =
              touchHoverTarget.classList.contains('drag-over-below');
            touchHoverTarget.classList.remove(
              'drag-over-above',
              'drag-over-below'
            );

            if (!isNaN(touchDragIndex) && !isNaN(targetIdx)) {
              let finalIdx = targetIdx;
              if (isBelow && targetIdx > touchDragIndex) {
                finalIdx = targetIdx;
              } else if (!isBelow && targetIdx > touchDragIndex) {
                finalIdx = targetIdx - 1;
              } else if (isBelow && targetIdx < touchDragIndex) {
                finalIdx = targetIdx + 1;
              }
              reorderQueue(touchDragIndex, finalIdx);
            }
          }
          item.classList.remove('is-touch-dragging');
          touchDragIndex = null;
          touchHoverTarget = null;
        },
        { passive: true }
      );

      handle.addEventListener('touchcancel', () => {
        if (touchHoverTarget) {
          touchHoverTarget.classList.remove(
            'drag-over-above',
            'drag-over-below'
          );
        }
        item.classList.remove('is-touch-dragging');
        touchDragIndex = null;
        touchHoverTarget = null;
      });
    }
  });
}

export function reorderQueue(fromIndex, toIndex) {
  if (!Array.isArray(state.queue)) return;
  if (fromIndex < 0 || fromIndex >= state.queue.length) return;
  if (toIndex < 0 || toIndex >= state.queue.length) return;
  if (fromIndex === toIndex) return;

  const currentSong = state.currentSong;
  const currentSongQueueId = state.queue[state.currentSongIndex]?._queueId;

  // Determine the current autoplay boundary before moving
  let prevAutoplayStart = state.queue.length;
  for (let i = Math.max(0, state.currentSongIndex) + 1; i < state.queue.length; i++) {
    if (state.queue[i]?._queueSource === 'autoplay') {
      prevAutoplayStart = i;
      break;
    }
  }

  // Perform reorder
  const [movedSong] = state.queue.splice(fromIndex, 1);

  // Exact YT Music behavior: dragging an Autoplay track above the Autoplay divider promotes it to user queue
  if (movedSong?._queueSource === 'autoplay' && toIndex < prevAutoplayStart) {
    movedSong._queueSource = 'user';
  }

  state.queue.splice(toIndex, 0, movedSong);

  // Preserve the currently playing track and its position
  if (currentSongQueueId) {
    const newIdx = state.queue.findIndex((s) => s._queueId === currentSongQueueId);
    if (newIdx !== -1) {
      state.currentSongIndex = newIdx;
    }
  } else if (currentSong) {
    const newIdx = state.queue.findIndex((s) => s.id === currentSong.id);
    if (newIdx !== -1) {
      state.currentSongIndex = newIdx;
    }
  }

  saveJSON(STORAGE.QUEUE, state.queue);
  renderQueuePanel();
  renderPlayerBar();
}

export function removeFromQueue(identifier) {
  if (!Array.isArray(state.queue)) return;
  const idx = state.queue.findIndex(
    (s) => (s && s._queueId === identifier) || (s && s.id === identifier)
  );
  if (idx === -1) return;
  if (idx === state.currentSongIndex) return; // Preserve currently playing song
  if (idx < state.currentSongIndex) {
    state.currentSongIndex--;
  }
  state.queue.splice(idx, 1);
  saveJSON(STORAGE.QUEUE, state.queue);
  renderQueuePanel();
  renderPlayerBar();
}

export function clearQueue() {
  if (!state.currentSong) {
    state.queue = [];
    state.currentSongIndex = 0;
  } else {
    const cur = state.queue[state.currentSongIndex] || state.currentSong;
    state.queue = [{ ...cur, _queueSource: 'user' }];
    state.currentSongIndex = 0;
  }
  saveJSON(STORAGE.QUEUE, state.queue);
  showToast('Queue cleared');
  renderQueuePanel();
  renderPlayerBar();
}

// Mobile mini-player swipe gestures (Swipe-down to dismiss, Swipe-up to expand)
export let miniPlayerTouchStartX = 0;
export let miniPlayerTouchStartY = 0;
export const SWIPE_THRESHOLD = 40;
let isMiniPlayerDragging = false;

if (miniPlayer) {
  miniPlayer.addEventListener(
    'touchstart',
    (e) => {
      e.stopPropagation();
      if (e.target.closest('button, .mini-player-btn, [data-action="toggle-play"], [data-action="dismiss-player"]')) {
        isMiniPlayerDragging = false;
        return;
      }
      miniPlayerTouchStartX = e.changedTouches[0].screenX;
      miniPlayerTouchStartY = e.changedTouches[0].screenY;
      isMiniPlayerDragging = true;
    },
    { passive: false }
  );

  miniPlayer.addEventListener(
    'touchmove',
    (e) => {
      e.stopPropagation();
      // Invisible gesture registration without DOM translation
      if (!isMiniPlayerDragging) return;
    },
    { passive: false }
  );

  miniPlayer.addEventListener(
    'touchend',
    (e) => {
      e.stopPropagation();
      if (!isMiniPlayerDragging) return;
      isMiniPlayerDragging = false;
      const touchEndX = e.changedTouches[0].screenX;
      const touchEndY = e.changedTouches[0].screenY;
      const diffX = touchEndX - miniPlayerTouchStartX;
      const diffY = touchEndY - miniPlayerTouchStartY;
      const absX = Math.abs(diffX);
      const absY = Math.abs(diffY);

      // 1. Horizontal Swipe (Swipe Left -> Next Track, Swipe Right -> Previous Track)
      if (absX > absY && absX > 35) {
        if (diffX < 0) {
          nextTrack();
        } else {
          previousTrack();
        }
        return;
      }

      // 2. Swipe Down to Dismiss
      if (diffY > 40 && diffY > absX) {
        dismissPlayer();
        return;
      }

      // 3. Swipe Up to Expand Fullscreen Player
      if (diffY < -35 && Math.abs(diffY) > absX) {
        openFullscreenPlayer();
        return;
      }
    },
    { passive: false }
  );

  miniPlayer.addEventListener('touchcancel', (e) => {
    e.stopPropagation();
    isMiniPlayerDragging = false;
  });
}
