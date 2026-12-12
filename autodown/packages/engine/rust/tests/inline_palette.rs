use autodown_core::{
    block_model::{attrGetStr, withPalette, InlineSpan, Mark},
    markdown_parser::parse_blocks,
    serializer::inlinesMd,
};

fn read(src: &str) -> Vec<InlineSpan> {
    parse_blocks(src, true).children.remove(0).inlines
}

fn get(s: &InlineSpan, key: &str) -> String {
    attrGetStr(s.attrs.clone(), key, "")
}

#[test]
fn palette_roundtrip_preserves_marks_links_and_independent_channels() {
    for (fg, bg) in [("red", "yellow"), ("green", "pink"), ("blue", "blue")] {
        let src = format!("同==**同🙂**=={{fg={fg} bg={bg}}}==[说明](a/b)=={{bg={bg}}}");
        let spans = read(&src);
        assert_eq!(spans.len(), 3);
        assert_eq!(get(&spans[0], "fg"), "");
        let marked = &spans[1];
        assert!(marked.marks.contains(&Mark::Strong));
        assert_eq!(marked.text, "同🙂");
        assert_eq!(get(marked, "fg"), fg);
        assert_eq!(get(marked, "bg"), bg);
        assert_eq!(get(&spans[2], "href"), "a/b");
        assert_eq!(inlinesMd(spans.clone()), src);
        assert_eq!(read(&inlinesMd(spans.clone())), spans);
        for (ink, paper) in [(fg, ""), ("", bg), ("", "")] {
            let changed = withPalette(marked.clone(), ink, paper);
            let again = read(&inlinesMd(vec![changed.clone()]));
            assert_eq!(get(&again[0], "fg"), ink);
            assert_eq!(get(&again[0], "bg"), paper);
            assert_eq!(again, vec![changed]);
        }
    }
    let link = read("[==字=={fg=red}](a)").remove(0);
    assert_eq!(get(&link, "href"), "a");
    assert_eq!(get(&link, "fg"), "red");
    assert_eq!(inlinesMd(vec![withPalette(link, "", "")]), "[字](a)");
}

#[test]
fn literal_unknown_and_code_are_not_palette_commands() {
    for source in [
        "a == b",
        "==文字==",
        "==字=={fg=red",
        "==字=={fg=plum}",
        "==字=={fg=red fg=red}",
        "==字=={bg=red;}",
        "`==字=={fg=red}`",
    ] {
        let spans = read(source);
        assert!(spans
            .iter()
            .all(|s| get(s, "fg").is_empty() && get(s, "bg").is_empty()));
        assert_eq!(inlinesMd(spans), source);
    }
}
