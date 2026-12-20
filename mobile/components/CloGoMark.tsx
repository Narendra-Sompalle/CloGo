import { Image, StyleSheet, Text } from 'react-native'

export function CloGoMark({ size = 40 }: { size?: number }) {
  return <Image
    accessible={false}
    source={require('../assets/clogo-icon.png')}
    style={{ width: size, height: size, borderRadius: size * .25 }}
  />
}

export function CloGoWordmark({ compact = false, size }: { compact?: boolean; size?: number }) {
  return <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.8} style={[styles.wordmark, compact && { fontSize: 18, letterSpacing: -.6 }, size != null && { fontSize: size }]}>CloGo</Text>
}

const styles = StyleSheet.create({ wordmark: { color: '#171722', fontSize: 21, fontWeight: '800', letterSpacing: -1, flexShrink: 1 } })
