import Svg, { Path, Rect } from 'react-native-svg';

export function AvalonMark({ size = 60 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessible={false}>
      <Rect width="100" height="100" rx="22" fill="#141418" />
      <Path
        fill="#F5F5F7"
        d="M50 9 62 37 58 66 66 86H54V65L50 56 46 65V86H34L42 66 38 37Z"
      />
      <Path
        fill="#FE8019"
        d="M19 36 33 49 36 66 27 86H15L27 64ZM81 36 67 49 64 66 73 86H85L73 64Z"
      />
    </Svg>
  );
}
