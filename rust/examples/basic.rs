use tlps::Document;

pub fn output() -> Result<String, Box<dyn std::error::Error>> {
    render()
}

fn render() -> Result<String, Box<dyn std::error::Error>> {
    let document = Document::parse("const host = \"localhost\"; const port = 8080;")?;
    Ok(format!(
        "{}:{}",
        document
            .value("host")
            .and_then(|v| v.as_str())
            .unwrap_or(""),
        document
            .value("port")
            .and_then(|v| v.as_number())
            .and_then(|n| n.as_u64().ok())
            .unwrap_or(0)
    ))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("{}", output()?);
    Ok(())
}
