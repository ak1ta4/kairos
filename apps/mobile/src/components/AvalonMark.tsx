import { Image } from 'react-native';

export function AvalonMark({ size = 60 }: { size?: number }) {
  return (
    <Image
      source={require('../../assets/icon.png')}
      accessible={false}
      style={{ width: size, height: size, borderRadius: size * 0.22 }}
    />
  );
}
