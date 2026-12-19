use tlps::OwnedNumber;

pub fn output() -> Result<String, Box<dyn std::error::Error>> {
    render()
}

fn render() -> Result<String, Box<dyn std::error::Error>> {
    let count = OwnedNumber::new("12_000")?;
    Ok(count.as_i64()?.to_string())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("{}", output()?);
    Ok(())
}
