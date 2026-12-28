"""Prepend the provided original PDF without altering its pages."""
from pathlib import Path
import sys
import pymupdf
root=Path(__file__).resolve().parents[1]
original=pymupdf.open(sys.argv[1])
hw=pymupdf.open(root/'output/pdf/DomDekor_Homework3.pdf')
assert len(hw)==6, f'Expected 6 new pages, got {len(hw)}'
merged=pymupdf.open()
merged.insert_pdf(original)
merged.insert_pdf(hw)
merged.save(root/'output/pdf/DomDekor_Homework1_2_3.pdf')
print(f'Combined {len(original)} original + {len(hw)} new = {len(merged)} pages.')
for n in (0,4,5):
    hw[n].get_pixmap(matrix=pymupdf.Matrix(1.2,1.2)).save(root/f'output/pdf/review-page-{n+1}.png')
