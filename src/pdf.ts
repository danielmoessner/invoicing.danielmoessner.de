import { jsPDF } from 'jspdf'
import regular from '@expo-google-fonts/open-sans/400Regular/OpenSans_400Regular.ttf?url'
import bold from '@expo-google-fonts/open-sans/700Bold/OpenSans_700Bold.ttf?url'
import imageUrl from './assets/tortuga.jpg'
import { logo, type Page } from './layout.ts'

async function bytes(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Druckdaten fehlen. Bitte Seite neu laden.')
  return new Uint8Array(await response.arrayBuffer())
}

function binaryString(data: Uint8Array) {
  let str = ''
  for (let i = 0; i < data.length; i += 8192)
    str += String.fromCharCode(...data.subarray(i, i + 8192))
  return str
}

export async function makePDF(pages: Page[], title: string) {
  const [normalFont, boldFont, image] = await Promise.all([bytes(regular), bytes(bold), bytes(imageUrl)])
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true, putOnlyUsedFonts: true })
  pdf.setProperties({ title })
  for (const [style, font] of [['normal', normalFont], ['bold', boldFont]] as const) {
    pdf.addFileToVFS(style + '.ttf', binaryString(font))
    pdf.addFont(style + '.ttf', 'OpenSans', style)
  }
  pages.forEach((page, index) => {
    if (index) pdf.addPage()
    pdf.addImage(image, 'JPEG', logo.x, logo.y, logo.width, logo.height, 'tortuga')
    for (const op of page) {
      if (op.kind === 'rect') {
        pdf.setFillColor(op.gray, op.gray, op.gray).rect(op.x, op.y, op.width, op.height, 'F')
      } else {
        pdf.setFont('OpenSans', op.bold ? 'bold' : 'normal').setFontSize(op.size)
        const font = pdf.getFont().metadata as unknown as { characterToGlyph(code: number): number }
        for (const char of op.value) {
          if (!font.characterToGlyph(char.codePointAt(0)!))
            throw new Error(`Das Zeichen „${char}“ wird von der PDF-Schrift nicht unterstützt.`)
        }
        pdf.text(op.value, op.x, op.y)
      }
    }
  })
  return pdf.output('blob')
}
