"use client";

import { useCallback, useLayoutEffect, useRef } from "react";

/** This close to the end still counts as reading along. */
const NEAR_BOTTOM_PX = 32;

/**
 * Keeps the newest words in view while the reader is at the bottom, and leaves the page alone once
 * they scroll up to read. `follow` goes back to the bottom, for a question they have just asked.
 * A window that is folded and unfolded, or closed and opened, is where the reader left it.
 */
export function useFollowBottom(content) {
  const containerRef = useRef(null);
  const isFollowing = useRef(true);
  const lastTop = useRef(0);

  const handleScroll = ({ currentTarget }) => {
    const { clientHeight, scrollHeight, scrollTop } = currentTarget;
    const isNearBottom = scrollHeight - scrollTop - clientHeight <= NEAR_BOTTOM_PX;
    if (scrollTop < lastTop.current - 1) {
      isFollowing.current = isNearBottom && scrollHeight === clientHeight;
    } else if (isNearBottom) {
      isFollowing.current = true;
    }
    lastTop.current = scrollTop;
  };

  const attach = useCallback((container) => {
    containerRef.current = container;
    if (container) {
      container.scrollTop = isFollowing.current ? container.scrollHeight : lastTop.current;
      lastTop.current = container.scrollTop;
    }
  }, []);

  const follow = () => {
    isFollowing.current = true;
  };

  // Before the browser paints, so new words and the scroll to them are one frame.
  // biome-ignore lint/correctness/useExhaustiveDependencies: The content is what makes the container grow.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (container && isFollowing.current) {
      container.scrollTop = container.scrollHeight;
      lastTop.current = container.scrollTop;
    }
  }, [content]);

  return { attach, follow, handleScroll };
}
