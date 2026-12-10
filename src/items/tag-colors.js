function linearChannel(byte) {
  const channel = byte / 255
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

export function contrastingTextColor(color, muted = false) {
  const [red, green, blue] = color.slice(1).match(/../g).map(hex => linearChannel(parseInt(hex, 16)))
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue
  const blackContrast = (luminance + 0.05) / 0.05
  const whiteContrast = 1.05 / (luminance + 0.05)
  const darkInk = blackContrast >= whiteContrast
  if (muted) {
    // Use the softest gray that keeps small text readable on this tag color.
    for (const gray of darkInk ? [80, 48, 16] : [208, 232, 248]) {
      const ink = linearChannel(gray) + 0.05
      const contrast = darkInk ? (luminance + 0.05) / ink : ink / (luminance + 0.05)
      if (contrast >= 4.5) return `rgb(${gray} ${gray} ${gray})`
    }
  }
  return darkInk ? '#000' : '#fff'
}
