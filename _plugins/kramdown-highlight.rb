#!/usr/bin/env ruby
#
# Turn Obsidian-style `==text==` into `<mark>text</mark>`.
#
# kramdown has no highlight syntax. Adding a span parser, instead of replacing
# text before or after rendering, leaves `==` inside code spans, code blocks and
# `$$` math alone, because kramdown parses those first. `\==` stays literal.
#
# Like Obsidian, the text must touch both markers, so `a == b` is not a highlight.

require 'kramdown'
require 'kramdown-parser-gfm'

module HighlightSyntax
  HIGHLIGHT_START = /==(?=[^\s=])/
  HIGHLIGHT_END = /==/

  def initialize(source, options)
    super
    @span_parsers << :highlight
  end

  def parse_highlight
    line = @src.current_line_number
    saved_pos = @src.save_pos
    marker = @src.scan(HIGHLIGHT_START)

    mark = Kramdown::Element.new(:html_element, 'mark', nil, category: :span, location: line)
    closed = parse_spans(mark, HIGHLIGHT_END) { @src.pre_match !~ /\s\z/ }

    if closed
      @src.scan(HIGHLIGHT_END)
      @tree.children << mark
    else
      @src.revert_pos(saved_pos)
      @src.pos += marker.length
      add_text(marker)
    end
  end
end

Kramdown::Parser::GFM.define_parser(:highlight, HighlightSyntax::HIGHLIGHT_START, '==')
Kramdown::Parser::GFM.prepend(HighlightSyntax)
