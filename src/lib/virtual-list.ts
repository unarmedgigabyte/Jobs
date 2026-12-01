export interface VirtualWindowInput {
  totalCount: number;
  scrollTop: number;
  viewportHeight: number;
  itemHeight: number;
  overscan?: number;
}

export interface VirtualWindow {
  startIndex: number;
  endIndex: number;
  topSpacerHeight: number;
  bottomSpacerHeight: number;
}

export function computeVirtualWindow({
  totalCount,
  scrollTop,
  viewportHeight,
  itemHeight,
  overscan = 4,
}: VirtualWindowInput): VirtualWindow {
  if (totalCount <= 0 || itemHeight <= 0 || viewportHeight <= 0) {
    return {
      startIndex: 0,
      endIndex: 0,
      topSpacerHeight: 0,
      bottomSpacerHeight: 0,
    };
  }

  const totalHeight = totalCount * itemHeight;
  const maxScrollTop = Math.max(0, totalHeight - viewportHeight);
  const clampedScrollTop = Math.max(0, Math.min(scrollTop, maxScrollTop));

  const firstVisible = Math.floor(clampedScrollTop / itemHeight);
  const visibleCount = Math.ceil(viewportHeight / itemHeight);
  const safeOverscan = Math.max(0, Math.floor(overscan));

  const startIndex = Math.max(0, firstVisible - safeOverscan);
  const endIndex = Math.min(totalCount, firstVisible + visibleCount + safeOverscan);

  return {
    startIndex,
    endIndex,
    topSpacerHeight: startIndex * itemHeight,
    bottomSpacerHeight: Math.max(0, (totalCount - endIndex) * itemHeight),
  };
}
